# Christmas Magic — Node.js + Express + Supabase

Production-oriented starter for the India-only Christmas gifting site. Includes mobile OTP login (Fast2SMS Smart OTP), per-mobile/per-plan free trials, Razorpay order + signature verification, unique gift URLs, public gift viewing, media links, reactions and replies.

## Plans
- Basic Christmas Wish — ₹49
- Christmas Magic — ₹99
- Christmas Forever — ₹149
- One free Basic trial per verified mobile number. Magic and Premium always require payment. The Basic trial is consumed when gift creation succeeds.

## 1. Create Supabase database
1. Create a Supabase project.
2. Open SQL Editor and run `supabase/schema.sql`.
3. Copy Project URL and `service_role` key from Project Settings → API.
4. Never put the service-role key in frontend code or commit it.

## 2. Configure Fast2SMS
1. Create and approve a Smart OTP template in Fast2SMS.
2. Copy its OTP ID and API key.
3. API Access must be enabled and the wallet/template must be active.
4. Add `FAST2SMS_API_KEY` and `FAST2SMS_OTP_ID` to environment variables.
5. OTP send and verify happen on the Express server. Fast2SMS Smart OTP docs: https://docs.fast2sms.com/reference/send-otp

## 3. Configure Razorpay
1. Use test mode first and create API keys.
2. Add `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
3. Configure webhook URL: `https://YOUR-APP/api/payments/webhook`
4. Subscribe to `payment.captured`, set a webhook secret, and add it as `RAZORPAY_WEBHOOK_SECRET`.
5. Switch to live keys only after account activation, KYC, domain and payment testing.

## 4. Run locally
```bash
cp .env.example .env
# Fill all values in .env
npm install
npm start
```
Open http://localhost:3000. For local development set `APP_URL=http://localhost:3000` and `COOKIE_SECURE=false`.

## 5. Deploy on Render
1. Push this project to your GitHub repository.
2. In Render choose New → Web Service and connect the repository.
3. Build command: `npm install`; Start command: `npm start`.
4. Add every variable from `.env.example` in Render → Environment. Set `APP_URL` to your final Render URL.
5. Run the SQL file in Supabase before testing.
6. Redeploy after setting variables.

## Media note
This starter accepts HTTPS media URLs, rather than uploading files itself. For public launch, add a private Supabase Storage bucket and signed upload flow (or another storage provider), validate MIME type/size, and store object paths rather than arbitrary URLs. Never put private media on a public file host.

## Important launch checklist
- Test OTP delivery and wrong/expired OTP behavior with a real Fast2SMS template.
- Test payment in Razorpay test mode; verify server-side signatures and webhooks.
- Add production DLT/template approvals, support contact, real legal text, privacy/data-retention policy, refund policy and grievance details before taking public payments.
- Add CAPTCHA/anti-bot protection and stricter per-IP/per-number throttles before public traffic.
- Premium scheduling currently blocks gift viewing until scheduled time; password is checked via unlock endpoint. Add persistent unlock session/rate limiting before high-traffic launch.
- Use a transactional RPC for atomic trial consumption and paid entitlement redemption before accepting real customer volume. This starter uses a unique database constraint as a basic duplicate-trial guard. Each successful gift consumes one paid entitlement.
- The visual site and core flows are implemented, but media uploads, QR generation, advanced reveal animations, music library licensing and fully interactive memory/quiz gameplay need their final production implementation before advertising those features as finished.
