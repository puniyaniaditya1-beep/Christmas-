let selectedPlan='basic', currentUser=null, usedTrials=[];
const $=id=>document.getElementById(id);
const show=id=>$(id).classList.add('open');
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>$(b.dataset.close).classList.remove('open'));

// Keep the existing input id so the current page markup remains compatible,
// but change its purpose from mobile number to email address.
const emailInput=$('mobile');
if(emailInput){
  emailInput.type='email';
  emailInput.name='email';
  emailInput.placeholder='Enter your email address';
  emailInput.autocomplete='email';
  emailInput.inputMode='email';
  emailInput.required=true;
  emailInput.setAttribute('aria-label','Email address');
  const label=emailInput.closest('label');
  if(label && label.firstChild && label.firstChild.nodeType===Node.TEXT_NODE)
    label.firstChild.textContent='Email address ';
}
const otpInput=$('otp');
if(otpInput){otpInput.inputMode='numeric';otpInput.autocomplete='one-time-code';otpInput.placeholder='Enter email verification code';}

$('loginOpen').onclick=()=>show('authModal');
async function api(url,options={}){
  const r=await fetch(url,{...options,credentials:'include',headers:{'Content-Type':'application/json',...(options.headers||{})}});
  const d=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(d.error||'Something went wrong');
  return d;
}
async function refreshUser(){try{const d=await api('/api/me');currentUser=d.user;return true}catch{return false}}
$('sendOtp').onclick=async()=>{
  try{
    const email=$('mobile').value.trim().toLowerCase();
    const d=await api('/api/auth/send-otp',{method:'POST',body:JSON.stringify({email})});
    $('authMsg').textContent=d.message;
    $('otp').hidden=false;$('verifyOtp').hidden=false;
  }catch(e){$('authMsg').textContent=e.message}
};
$('verifyOtp').onclick=async()=>{
  try{
    const d=await api('/api/auth/verify-otp',{method:'POST',body:JSON.stringify({email:$('mobile').value.trim().toLowerCase(),otp:$('otp').value.trim()})});
    currentUser=d.user;$('authMsg').textContent='Email verified! You are logged in.';
    setTimeout(()=>$('authModal').classList.remove('open'),700);
    if(window.pendingPlan)openBuilder(window.pendingPlan);
  }catch(e){$('authMsg').textContent=e.message}
};
document.querySelectorAll('.choose').forEach(b=>b.onclick=async()=>{
  selectedPlan=b.dataset.plan;window.pendingPlan=selectedPlan;
  if(!await refreshUser()){show('authModal');return}
  openBuilder(selectedPlan);
});
async function openBuilder(plan){
  selectedPlan=plan;
  const d=await api('/api/plans/status');usedTrials=d.usedTrials;
  $('builderPlan').textContent=d.plans[plan].name+' · ₹'+d.plans[plan].price;
  $('trialInfo').textContent=plan==='basic'
    ?(usedTrials.includes('basic')?'Your one Basic free trial has already been used. Payment is required.':'Your one free Basic trial is available.')
    :'Payment is required for this plan.\nFree trial is available only on Basic, once per verified email address.';
  buildExtras(plan);show('builderModal');
}
function buildExtras(plan){
  let html='';
  if(plan!=='basic'){
    html+=`<div class="extra-block"><label>Photo URLs (one per line; up to ${plan==='magic'?5:10})<textarea name="photoUrls" rows="3" placeholder="https://..."></textarea></label><small>Upload your media to a trusted storage provider and paste shareable direct URLs. Do not use private links.</small><label>Voice note URL<input name="voiceUrl" type="url" placeholder="https://..."></label><label>Video URL<input name="videoUrl" type="url" placeholder="https://..."></label></div><div class="extra-block"><label>Closing message<textarea name="closingMessage" rows="2"></textarea></label><label>Digital gifts (up to 3, comma separated)<input name="giftItems" placeholder="A virtual hug, Movie night, ..."></label><label>Memory questions (Question|Answer, one per line)<textarea name="memoryGame" rows="2"></textarea></label></div>`;
  }
  if(plan==='premium')html+=`<div class="extra-block"><label>Password (at least 4 characters)<input name="password" type="password"></label><label>Schedule reveal (optional)<input name="scheduledAt" type="datetime-local"></label><label>Quiz (Question|Answer, one per line)<textarea name="quiz" rows="2"></textarea></label><label>Staged reveal messages (one per line)<textarea name="stagedReveal" rows="3"></textarea></label></div>`;
  $('extraFields').innerHTML=html;
}
function lines(s){return(s||'').split('\n').map(x=>x.trim()).filter(Boolean)}
function pairs(s){return lines(s).map(x=>{const i=x.indexOf('|');return i<0?null:{question:x.slice(0,i).trim(),answer:x.slice(i+1).trim()}}).filter(x=>x&&x.question&&x.answer)}
$('giftForm').onsubmit=async e=>{
  e.preventDefault();$('builderMsg').textContent='Creating your gift…';
  const f=new FormData(e.target),val=k=>String(f.get(k)||'').trim();
  const data={plan:selectedPlan,recipientName:val('recipientName'),senderName:val('senderName'),relationship:val('relationship'),message:val('message'),theme:val('theme'),photoUrls:lines(val('photoUrls')),voiceUrl:val('voiceUrl'),videoUrl:val('videoUrl'),closingMessage:val('closingMessage'),giftItems:val('giftItems').split(',').map(x=>x.trim()).filter(Boolean),memoryGame:pairs(val('memoryGame')),password:val('password')||undefined,scheduledAt:val('scheduledAt')?new Date(val('scheduledAt')).toISOString():undefined,quiz:pairs(val('quiz')),stagedReveal:lines(val('stagedReveal'))};
  try{
    let result;
    if(selectedPlan!=='basic'||usedTrials.includes('basic'))await payForPlan();
    result=await api('/api/gifts',{method:'POST',body:JSON.stringify(data)});
    $('builderMsg').innerHTML=`Gift created! <a href="${result.url}" target="_blank" rel="noopener">Open your gift</a>`;
  }catch(err){$('builderMsg').textContent=err.message}
};
async function payForPlan(){
  const order=await api('/api/payments/order',{method:'POST',body:JSON.stringify({plan:selectedPlan})});
  if(!window.Razorpay)throw new Error('Payment checkout could not load.');
  return new Promise((resolve,reject)=>{
    const rz=new Razorpay({key:order.keyId,amount:order.amount,currency:order.currency,name:'Christmas Magic',description:order.planName,order_id:order.orderId,
      handler:async response=>{try{await api('/api/payments/verify',{method:'POST',body:JSON.stringify(response)});resolve()}catch(e){reject(e)}},
      modal:{ondismiss:()=>reject(new Error('Payment cancelled.'))}});
    rz.on('payment.failed',()=>reject(new Error('Payment failed. Please try again.')));
    rz.open();
  });
}
