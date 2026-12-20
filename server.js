import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const required = ['APP_URL','JWT_SECRET','SUPABASE_URL','SUPABASE_SERVICE_ROLE_KEY',
  'FAST2SMS_API_KEY','FAST2SMS_OTP_ID','RAZORPAY_KEY_ID','RAZORPAY_KEY_SECRET'];
for (const k of required) if (!process.env[k]) console.warn(`Missing environment variable: ${k}`);

const supabase = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { persistSession: false, autoRefreshToken: false } }) : null;
const razorpay = process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET
  ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET }) : null;

const PLANS = {
  basic: { name:'Basic Christmas Wish', price:49, photos:0, videoSeconds:0 },
  magic: { name:'Christmas Magic', price:99, photos:5, videoSeconds:60 },
  premium: { name:'Christmas Forever', price:149, photos:10, videoSeconds:120 }
};
const isProd = process.env.NODE_ENV === 'production';
app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.APP_URL, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = Buffer.from(buf); } }));
app.use(express.static(path.join(__dirname, 'public')));
const limiter = rateLimit({ windowMs: 15*60*1000, limit: 60, standardHeaders: true, legacyHeaders: false });
app.use('/api/', limiter);

function dbReady(res) {
  if (!supabase) { res.status(503).json({error:'Database is not configured. Add Supabase environment variables.'}); return false; }
  return true;
}
function auth(req,res,next) {
  try {
    const token = req.cookies.cm_session;
    if (!token) return res.status(401).json({error:'Please log in with your mobile number.'});
    req.user = jwt.verify(token, process.env.JWT_SECRET);
    next();
  } catch { return res.status(401).json({error:'Session expired. Please log in again.'}); }
}
function setSession(res,user) {
  const token = jwt.sign({ id:user.id, mobile:user.mobile }, process.env.JWT_SECRET, { expiresIn:'7d' });
  res.cookie('cm_session', token, { httpOnly:true, secure:isProd && process.env.COOKIE_SECURE !== 'false',
    sameSite:'lax', maxAge:7*24*60*60*1000, path:'/' });
}
const mobileSchema = z.string().regex(/^[6-9][0-9]{9}$/);
const planSchema = z.enum(['basic','magic','premium']);
const safeText = (max=2000) => z.string().trim().min(1).max(max);

app.get('/api/health', (_req,res)=>res.json({ok:true, service:'Christmas Magic'}));

app.post('/api/auth/send-otp', async (req,res) => {
  const parsed = mobileSchema.safeParse(String(req.body.mobile || '').replace(/\\D/g,'').slice(-10));
  if (!parsed.success) return res.status(400).json({error:'Enter a valid 10-digit Indian mobile number.'});
  if (!process.env.FAST2SMS_API_KEY || !process.env.FAST2SMS_OTP_ID)
    return res.status(503).json({error:'Fast2SMS is not configured yet.'});
  try {
    const r = await fetch('https://www.fast2sms.com/dev/otp/send', {
      method:'POST', headers:{authorization:process.env.FAST2SMS_API_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({ mobile:parsed.data, otp_id:process.env.FAST2SMS_OTP_ID, otp_length:6, otp_expiry:5 })
    });
    const data = await r.json();
    if (!r.ok || data.return !== true) return res.status(502).json({error:data.message || 'Could not send OTP.'});
    res.json({ok:true,message:'OTP sent. It expires in 5 minutes.'});
  } catch { res.status(502).json({error:'OTP service unavailable. Please try again.'}); }
});

app.post('/api/auth/verify-otp', async (req,res) => {
  if (!dbReady(res)) return;
  const mobile = String(req.body.mobile || '').replace(/\\D/g,'').slice(-10);
  const otp = String(req.body.otp || '').trim();
  if (!mobileSchema.safeParse(mobile).success || !/^\\d{4,10}$/.test(otp))
    return res.status(400).json({error:'Enter a valid mobile number and OTP.'});
  try {
    const r = await fetch('https://www.fast2sms.com/dev/otp/verify', {
      method:'POST', headers:{authorization:process.env.FAST2SMS_API_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({mobile,otp})
    });
    const data = await r.json();
    if (!r.ok || data.return !== true || !String(data.message||'').toLowerCase().includes('verified'))
      return res.status(400).json({error:data.message || 'Incorrect or expired OTP.'});
    let {data:user,error} = await supabase.from('app_users').upsert({mobile},{onConflict:'mobile'}).select('id,mobile').single();
    if (error) throw error;
    setSession(res,user);
    res.json({ok:true,user:{mobile:user.mobile}});
  } catch (e) { console.error(e); res.status(500).json({error:'Could not complete login.'}); }
});

app.post('/api/auth/logout',(req,res)=>{res.clearCookie('cm_session',{path:'/'});res.json({ok:true});});
app.get('/api/me',auth,(req,res)=>res.json({user:{mobile:req.user.mobile}}));

app.get('/api/plans/status',auth,async(req,res)=>{
  if(!dbReady(res)) return;
  const {data,error}=await supabase.from('trials').select('plan').eq('user_id',req.user.id);
  if(error) return res.status(500).json({error:'Could not load trial status.'});
  res.json({plans:PLANS,usedTrials:(data||[]).map(x=>x.plan)});
});

app.post('/api/payments/order',auth,async(req,res)=>{
  if(!dbReady(res)) return;
  if(!razorpay) return res.status(503).json({error:'Razorpay is not configured.'});
  const p=planSchema.safeParse(req.body.plan);
  if(!p.success) return res.status(400).json({error:'Select a valid plan.'});
  try {
    const plan=p.data;
    if(plan==='basic') {
      const {data:trial}=await supabase.from('trials').select('id').eq('user_id',req.user.id).eq('plan','basic').maybeSingle();
      if(!trial) return res.status(409).json({error:'Your one Basic free trial is still available. Use it before purchasing Basic.'});
    }
    const amount=PLANS[plan].price*100;
    const order=await razorpay.orders.create({amount,currency:'INR',receipt:`cm_${crypto.randomUUID().slice(0,20)}`,notes:{user_id:req.user.id,plan}});
    const {error}=await supabase.from('payments').insert({user_id:req.user.id,plan,amount_paise:amount,razorpay_order_id:order.id,status:'created'});
    if(error) throw error;
    res.json({orderId:order.id,amount,currency:'INR',keyId:process.env.RAZORPAY_KEY_ID,planName:PLANS[plan].name});
  } catch(e){console.error(e);res.status(500).json({error:'Could not create payment order.'});}
});

app.post('/api/payments/verify',auth,async(req,res)=>{
  if(!dbReady(res)) return;
  const {razorpay_order_id,razorpay_payment_id,razorpay_signature}=req.body||{};
  if(!razorpay_order_id||!razorpay_payment_id||!razorpay_signature) return res.status(400).json({error:'Missing payment details.'});
  const expected=crypto.createHmac('sha256',process.env.RAZORPAY_KEY_SECRET).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
  const a=Buffer.from(expected), b=Buffer.from(String(razorpay_signature));
  if(a.length!==b.length || !crypto.timingSafeEqual(a,b)) return res.status(400).json({error:'Payment signature verification failed.'});
  const {data:payment,error}=await supabase.from('payments').select('*').eq('razorpay_order_id',razorpay_order_id).eq('user_id',req.user.id).single();
  if(error||!payment) return res.status(404).json({error:'Payment order not found.'});
  const {error:updateError}=await supabase.from('payments').update({status:'paid',razorpay_payment_id,paid_at:new Date().toISOString()}).eq('id',payment.id);
  if(updateError) return res.status(500).json({error:'Could not record payment.'});
  res.json({ok:true,plan:payment.plan});
});

app.post('/api/payments/webhook',express.raw({type:'application/json'}),async(req,res)=>{
  if(!supabase || !process.env.RAZORPAY_WEBHOOK_SECRET) return res.status(503).end();
  const signature=req.headers['x-razorpay-signature'];
  const expected=crypto.createHmac('sha256',process.env.RAZORPAY_WEBHOOK_SECRET).update(req.rawBody || Buffer.from('')).digest('hex');
  if(!signature || signature!==expected) return res.status(400).send('Invalid signature');
  try {
    const event=JSON.parse(req.body.toString());
    if(event.event==='payment.captured') {
      const p=event.payload?.payment?.entity;
      if(p?.order_id) await supabase.from('payments').update({status:'paid',razorpay_payment_id:p.id,paid_at:new Date().toISOString()}).eq('razorpay_order_id',p.order_id);
    }
    res.json({received:true});
  } catch {res.status(400).end();}
});

const giftSchema=z.object({
  plan:planSchema, recipientName:safeText(80), senderName:safeText(80), relationship:safeText(80),
  message:safeText(2000), theme:z.string().max(40).default('classic'),
  musicUrl:z.string().url().optional().or(z.literal('')),
  photoUrls:z.array(z.string().url()).max(10).default([]),
  voiceUrl:z.string().url().optional().or(z.literal('')),
  videoUrl:z.string().url().optional().or(z.literal('')),
  closingMessage:z.string().max(1000).optional(),
  giftItems:z.array(z.string().max(100)).max(3).default([]),
  memoryGame:z.array(z.object({question:z.string().max(200),answer:z.string().max(200)})).max(5).default([]),
  password:z.string().min(4).max(40).optional(),
  scheduledAt:z.string().datetime().optional(),
  quiz:z.array(z.object({question:z.string().max(200),answer:z.string().max(200)})).max(5).default([]),
  stagedReveal:z.array(z.string().max(500)).max(5).default([])
});

app.post('/api/gifts',auth,async(req,res)=>{
  if(!dbReady(res)) return;
  const parsed=giftSchema.safeParse(req.body);
  if(!parsed.success) return res.status(400).json({error:'Please check the gift details and limits.'});
  const v=parsed.data, plan=PLANS[v.plan];
  if(v.photoUrls.length>plan.photos) return res.status(400).json({error:`This plan allows up to ${plan.photos} photos.`});
  if(v.plan==='basic' && (v.videoUrl||v.voiceUrl||v.giftItems.length)) return res.status(400).json({error:'Upgrade to use voice, video or interactive gifts.'});
  if(v.plan==='magic' && v.videoUrl && plan.videoSeconds<1) return res.status(400).json({error:'Video not available on this plan.'});
  if(v.plan!=='premium' && (v.password||v.scheduledAt||v.quiz.length||v.stagedReveal.length))
    return res.status(400).json({error:'Password, scheduling, quiz and staged reveals require Premium.'});
  try {
    // A trial is consumed only after gift creation succeeds; unique(user_id,plan) prevents reuse.
    const {data:trial}=v.plan==='basic'
      ? await supabase.from('trials').select('id').eq('user_id',req.user.id).eq('plan','basic').maybeSingle()
      : {data:null};
    const basicTrialAvailable = v.plan==='basic' && !trial;
    if(!basicTrialAvailable) {
      const {data:paid}=await supabase.from('payments').select('id').eq('user_id',req.user.id).eq('plan',v.plan).eq('status','paid').limit(1);
      if(!paid?.length) return res.status(402).json({error:v.plan==='basic'?'Your Basic free trial has already been used. Please complete payment.':'Payment is required for this plan. Please complete payment.'});
    }
    const slug=crypto.randomBytes(9).toString('base64url');
    const passwordHash=v.password?crypto.createHash('sha256').update(v.password).digest('hex'):null;
    const row={user_id:req.user.id,plan:v.plan,slug,recipient_name:v.recipientName,sender_name:v.senderName,
      relationship:v.relationship,message:v.message,theme:v.theme,music_url:v.musicUrl||null,
      photo_urls:v.photoUrls,voice_url:v.voiceUrl||null,video_url:v.videoUrl||null,
      closing_message:v.closingMessage||null,gift_items:v.giftItems,memory_game:v.memoryGame,
      password_hash:passwordHash,scheduled_at:v.scheduledAt||null,quiz:v.quiz,staged_reveal:v.stagedReveal};
    const {data:gift,error}=await supabase.from('gifts').insert(row).select('id,slug').single();
    if(error) throw error;
    if(basicTrialAvailable) {
      const {error:trialError}=await supabase.from('trials').insert({user_id:req.user.id,plan:'basic'});
      if(trialError) { await supabase.from('gifts').delete().eq('id',gift.id); throw trialError; }
    } else {
      const {data:entitlement}=await supabase.from('payments').select('id').eq('user_id',req.user.id).eq('plan',v.plan).eq('status','paid').order('paid_at',{ascending:true}).limit(1).single();
      if(entitlement) await supabase.from('payments').update({status:'redeemed'}).eq('id',entitlement.id);
    }
    res.status(201).json({ok:true,url:`${process.env.APP_URL}/gift/${gift.slug}`});
  } catch(e){console.error(e);res.status(500).json({error:'Could not create your gift. Please try again.'});}
});

app.get('/api/gifts/:slug',async(req,res)=>{
  if(!dbReady(res)) return;
  const {data:g,error}=await supabase.from('gifts').select('id,plan,slug,recipient_name,sender_name,relationship,message,theme,music_url,photo_urls,voice_url,video_url,closing_message,gift_items,memory_game,scheduled_at,quiz,staged_reveal,password_hash,created_at').eq('slug',req.params.slug).single();
  if(error||!g) return res.status(404).json({error:'This Christmas gift was not found.'});
  if(g.scheduled_at && new Date(g.scheduled_at)>new Date()) return res.status(403).json({scheduled:true,availableAt:g.scheduled_at});
  const {password_hash,...safe}=g;
  if(password_hash) return res.json({passwordProtected:true});
  res.json({...safe,passwordProtected:false});
});
app.post('/api/gifts/:slug/unlock',async(req,res)=>{
  if(!dbReady(res)) return;
  const {data:g}=await supabase.from('gifts').select('*').eq('slug',req.params.slug).single();
  if(!g) return res.status(404).json({error:'Gift not found.'});
  if(g.scheduled_at && new Date(g.scheduled_at)>new Date()) return res.status(403).json({error:'This gift is not available yet.'});
  const supplied=crypto.createHash('sha256').update(String(req.body.password||'')).digest('hex');
  if(!g.password_hash || !crypto.timingSafeEqual(Buffer.from(g.password_hash),Buffer.from(supplied))) return res.status(403).json({error:'Incorrect password.'});
  const {password_hash,...safe}=g;
  res.json({ok:true,gift:safe});
});
app.post('/api/gifts/:slug/reactions',async(req,res)=>{
  if(!dbReady(res)) return;
  const reaction=String(req.body.reaction||'').slice(0,16);
  if(!['❤️','😍','🎄','🥹','🎁','✨'].includes(reaction)) return res.status(400).json({error:'Invalid reaction.'});
  const {data:g}=await supabase.from('gifts').select('id').eq('slug',req.params.slug).single();
  if(!g) return res.status(404).json({error:'Gift not found.'});
  await supabase.from('gift_reactions').insert({gift_id:g.id,reaction,sender_name:String(req.body.senderName||'Guest').slice(0,60)});
  res.json({ok:true});
});
app.post('/api/gifts/:slug/replies',async(req,res)=>{
  if(!dbReady(res)) return;
  const reply=String(req.body.reply||'').trim().slice(0,500);
  if(!reply) return res.status(400).json({error:'Write a reply first.'});
  const {data:g}=await supabase.from('gifts').select('id').eq('slug',req.params.slug).single();
  if(!g) return res.status(404).json({error:'Gift not found.'});
  await supabase.from('gift_replies').insert({gift_id:g.id,sender_name:String(req.body.senderName||'Guest').slice(0,60),reply});
  res.json({ok:true});
});

app.get('/gift/:slug',(_req,res)=>res.sendFile(path.join(__dirname,'public','gift.html')));
app.get('*',(_req,res)=>res.sendFile(path.join(__dirname,'public','index.html')));
const port=process.env.PORT||3000;
app.listen(port,()=>console.log(`Christmas Magic running on ${port}`));
