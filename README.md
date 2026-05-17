# 🍔 The Burger Company — WhatsApp Agent

AI-powered WhatsApp agent for The Burger Company, Ballia.

## Features
- 🎡 Spin the Wheel (once per week)
- 👥 Referral System (15% off for referrer + new customer)
- 🎂 Birthday Surprise tracking
- 📢 Broadcast to all customers
- 💬 AI-powered free chat (Groq/LLaMA)
- 📋 Waitlist management

## Deploy on Railway (5 minutes)

### Step 1 — Upload to GitHub
1. Go to github.com → New repository → name it "burger-agent"
2. Upload all files (index.js, package.json)
3. Click "Commit changes"

### Step 2 — Deploy on Railway
1. Go to railway.app → New Project
2. Click "Deploy from GitHub repo"
3. Select "burger-agent"
4. Railway will auto-detect Node.js and deploy

### Step 3 — Add Environment Variables
In Railway dashboard → your project → Variables → Add all from .env.example:

| Variable | Value |
|---|---|
| WHATSAPP_TOKEN | Your Meta access token |
| PHONE_NUMBER_ID | 1133519956510382 |
| GROQ_API_KEY | Your Groq key |
| VERIFY_TOKEN | burgercompany2024 |
| ADMIN_SECRET | tbc-admin-ballia-2024 |

### Step 4 — Get your URL
Railway gives you a URL like: https://burger-agent-production.up.railway.app
Copy this URL.

### Step 5 — Set Webhook in Meta
Go to Meta Developer → WhatsApp → Step 2. Production Setup → Configure Webhooks:
- Callback URL: https://your-railway-url.up.railway.app/webhook
- Verify Token: burgercompany2024
Click "Verify and Save"

### Step 6 — Subscribe to messages
In webhook settings, subscribe to: messages

## Admin Endpoints

### Send broadcast to all customers
POST /broadcast
Body: { "message": "Aaj ka offer!", "secret": "tbc-admin-ballia-2024" }

### View waitlist
GET /waitlist?secret=tbc-admin-ballia-2024

### View all customers
GET /customers?secret=tbc-admin-ballia-2024

## Customer Commands
- Hi / Hello / Menu → Main menu
- SPIN → Spin the wheel
- REFER → Get referral code
- OFFERS → See current offers
- 1-6 → Menu options
