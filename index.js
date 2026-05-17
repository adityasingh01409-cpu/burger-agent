const express = require('express');
const app = express();
app.use(express.json());

// ─── CONFIG ────────────────────────────────────────────────────────────────
const VERIFY_TOKEN     = process.env.VERIFY_TOKEN     || 'burgercompany2024';
const WHATSAPP_TOKEN   = process.env.WHATSAPP_TOKEN;
const PHONE_NUMBER_ID  = process.env.PHONE_NUMBER_ID;
const GROQ_API_KEY     = process.env.GROQ_API_KEY;

// ─── IN-MEMORY STORE ────────────────────────────────────────────────────────
// In production replace with a real DB (Supabase / MongoDB)
const customers = {};      // { phone: { name, birthday, visits, referralCode, referredBy, lastVisit, spinLastUsed, joined } }
const waitlist  = [];      // [ { name, phone } ]
const offers    = {        // spin wheel prizes
  items: [
    { label: 'Free Fries 🍟',        weight: 30 },
    { label: '10% Off Next Visit',   weight: 25 },
    { label: 'Free Drink 🥤',        weight: 20 },
    { label: 'Buy 1 Get 1 Weekend',  weight: 10 },
    { label: 'Lucky Draw Entry 🎟️',  weight: 10 },
    { label: 'Better Luck Next Time', weight: 5 },
  ]
};

// ─── HELPERS ────────────────────────────────────────────────────────────────
function generateReferralCode(name) {
  return 'TBC-' + name.slice(0, 3).toUpperCase() + Math.floor(1000 + Math.random() * 9000);
}

function spinWheel() {
  const total = offers.items.reduce((s, i) => s + i.weight, 0);
  let rand = Math.random() * total;
  for (const item of offers.items) {
    rand -= item.weight;
    if (rand <= 0) return item.label;
  }
  return offers.items[0].label;
}

function canSpin(phone) {
  const c = customers[phone];
  if (!c || !c.spinLastUsed) return true;
  const daysSince = (Date.now() - c.spinLastUsed) / (1000 * 60 * 60 * 24);
  return daysSince >= 7;
}

function isReturning(phone) {
  return !!customers[phone];
}

async function sendMessage(to, text) {
  const url = `https://graph.facebook.com/v19.0/${PHONE_NUMBER_ID}/messages`;
  const body = {
    messaging_product: 'whatsapp',
    to,
    type: 'text',
    text: { body: text }
  };
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) console.error('Send error:', JSON.stringify(data));
  return data;
}

async function getAIReply(systemPrompt, userMessage, history = []) {
  const messages = [
    { role: 'system', content: systemPrompt },
    ...history,
    { role: 'user', content: userMessage }
  ];
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${GROQ_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages,
      temperature: 0.7,
      max_tokens: 300
    })
  });
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || '';
}

// ─── CONVERSATION SESSIONS ───────────────────────────────────────────────────
const sessions = {};  // { phone: { step, data, history } }

function getSession(phone) {
  if (!sessions[phone]) sessions[phone] = { step: 'start', data: {}, history: [] };
  return sessions[phone];
}

function setStep(phone, step) {
  sessions[phone].step = step;
}

// ─── MAIN AGENT BRAIN ────────────────────────────────────────────────────────
async function handleMessage(phone, message) {
  const msg     = message.trim().toLowerCase();
  const session = getSession(phone);
  const isNew   = !isReturning(phone);

  // ── MENU SHORTCUTS (work from any step) ──
  if (['menu', 'help', 'hi', 'hello', 'hii', 'hey', 'namaste', 'namaskar'].includes(msg)) {
    session.step = 'menu';
  }
  if (msg === 'spin' || msg === 'spin the wheel') session.step = 'spin';
  if (msg === 'refer' || msg === 'referral')       session.step = 'refer';
  if (msg === 'offers' || msg === 'offer')         session.step = 'offers';

  // ── STEP MACHINE ──
  switch (session.step) {

    // ── FIRST TIME ──
    case 'start': {
      if (isNew) {
        setStep(phone, 'ask_name');
        return `Welcome to The Burger Company! 🍔

Ballia mein kuch naya aa raha hai — aur aap pehle logon mein se hain jo yahan tak pahunche.

Apna naam batayein? 😊`;
      } else {
        const c = customers[phone];
        setStep(phone, 'menu');
        return `Welcome back, ${c.name}! 🍔

Aapke ${c.visits} visit ho chuke hain hamare saath. Kya chahiye aaj?

1️⃣  Menu & Offers dekhein
2️⃣  Spin the Wheel 🎡
3️⃣  Apna Referral Code lein
4️⃣  Feedback dein

Koi bhi number bhejein ya seedha poochh lein.`;
      }
    }

    // ── NEW CUSTOMER ONBOARDING ──
    case 'ask_name': {
      session.data.name = message.trim();
      setStep(phone, 'ask_birthday');
      return `Shukriya, ${session.data.name}! 😊

Aapka birthday kab hai? (DD/MM format mein likhein, jaise 15/08)
Birthday pe hum aapko ek special surprise bhejte hain 🎂`;
    }

    case 'ask_birthday': {
      const bdayRegex = /^(\d{1,2})\/(\d{1,2})$/;
      if (!bdayRegex.test(message.trim())) {
        return `Please birthday DD/MM format mein likhein, jaise 15/08 😊`;
      }
      session.data.birthday = message.trim();
      setStep(phone, 'ask_referral');
      return `Perfect! Kisi ne aapko refer kiya tha kya? 
Agar haan, toh unka referral code bhejein (TBC- se shuru hoga).
Agar nahi, toh "no" likhein. 🍔`;
    }

    case 'ask_referral': {
      let referredBy = null;
      if (msg !== 'no' && msg.startsWith('tbc-')) {
        // find who referred
        const referrer = Object.values(customers).find(c => c.referralCode?.toLowerCase() === msg);
        if (referrer) {
          referredBy = referrer.referralCode;
          referrer.visits = (referrer.visits || 0) + 0; // don't add visit, add reward
          referrer.rewards = (referrer.rewards || []);
          referrer.rewards.push('Referral bonus: 15% off');
          // notify referrer
          const referrerPhone = Object.keys(customers).find(p => customers[p].referralCode?.toLowerCase() === msg);
          if (referrerPhone) {
            await sendMessage(referrerPhone,
              `${session.data.name} ne aapka referral code use kiya! 🎉\nAapko 15% off mil gaya hai next visit pe. The Burger Company ki taraf se shukriya! 🍔`
            );
          }
        }
      }

      // Register customer
      const referralCode = generateReferralCode(session.data.name);
      customers[phone] = {
        name:         session.data.name,
        birthday:     session.data.birthday,
        visits:       0,
        referralCode,
        referredBy,
        joined:       new Date().toISOString(),
        lastVisit:    null,
        spinLastUsed: null,
        rewards:      []
      };
      waitlist.push({ name: session.data.name, phone });
      setStep(phone, 'menu');

      return `Welcome to The Burger Company family, ${session.data.name}! 🎉🍔

Aap hamare waitlist mein aa gaye hain. Opening ke din sabse pehle aapko hi update milega!

Aapka personal referral code hai:
*${referralCode}*

Apne doston ko yeh code bhejein — jab woh join karein, aapko 15% off milega! 🙌

Aur haan — opening se pehle ek baar *SPIN* likhein aur lucky draw try karein! 🎡`;
    }

    // ── MENU ──
    case 'menu': {
      const c = customers[phone];
      const name = c ? c.name : 'aap';
      setStep(phone, 'menu');
      return `The Burger Company 🍔
      
Kya karein aaj, ${name}?

1️⃣  Menu & Offers dekhein
2️⃣  Spin the Wheel 🎡 (hafte mein ek baar free!)
3️⃣  Referral Code lein — dost ko bhejein, 15% off paayein
4️⃣  Swiggy/Zomato pe order karein 🛵
5️⃣  Feedback dein ⭐
6️⃣  Hamse baat karein 💬

Koi bhi number bhejein.`;
    }

    // ── SPIN THE WHEEL ──
    case 'spin': {
      if (!customers[phone]) {
        setStep(phone, 'start');
        return `Pehle register karein! "Hi" likhein aur shuru karein. 😊`;
      }
      if (!canSpin(phone)) {
        const next = new Date(customers[phone].spinLastUsed + 7 * 24 * 60 * 60 * 1000);
        const days = Math.ceil((next - Date.now()) / (1000 * 60 * 60 * 24));
        setStep(phone, 'menu');
        return `Aapne is hafte pehle hi spin kar liya hai! 🎡\n${days} din baad phir try karein.\n\nKuch aur chahiye? "Menu" likhein.`;
      }
      const prize = spinWheel();
      customers[phone].spinLastUsed = Date.now();
      customers[phone].rewards = customers[phone].rewards || [];
      customers[phone].rewards.push(prize);
      setStep(phone, 'menu');

      if (prize === 'Better Luck Next Time') {
        return `🎡 Wheel ghoom rahi hai...\n\n...aur result hai: *Better Luck Next Time!* 😅\n\nKoi baat nahi — agli baar zaroor kuch achha milega! Hafte mein ek baar spin kar sakte hain.\n\nKuch aur? "Menu" likhein.`;
      }
      return `🎡 Wheel ghoom rahi hai...\n\n🎉 Congratulations ${customers[phone].name}!\n\nAapne jeeta: *${prize}*!\n\nYeh offer save kar lein — outlet pe aake dikhaana hoga. Valid hai 30 din tak. 🍔\n\nKuch aur? "Menu" likhein.`;
    }

    // ── REFERRAL ──
    case 'refer': {
      if (!customers[phone]) {
        setStep(phone, 'start');
        return `Pehle register karein! "Hi" likhein aur shuru karein. 😊`;
      }
      const c = customers[phone];
      setStep(phone, 'menu');
      return `Aapka Referral Code 🎟️

*${c.referralCode}*

Apne doston ko yeh code bhejein. Jab woh The Burger Company join karein aur yeh code use karein:
✅ Unhe welcome gift milega
✅ Aapko 15% off milega next visit pe

Jitne zyada dost, utne zyada rewards! 🍔

"Menu" likhein wapas jaane ke liye.`;
    }

    // ── OFFERS ──
    case 'offers': {
      setStep(phone, 'menu');
      return `Current Offers 🔥

🍟 Combo Deal: Burger + Fries + Drink — special price coming soon!
🎡 Spin the Wheel — hafte mein ek baar free spin
👥 Refer a Friend — 15% off dono ko
📸 250 Likes Challenge — apni post pe 250 likes laao, free burger paao!
🎂 Birthday Surprise — birthday month mein special offer

Opening date announce hote hi aur bhi offers aayenge! Stay tuned. 🍔

"Menu" likhein wapas jaane ke liye.`;
    }

    // ── NUMBER OPTIONS ──
    default: {
      // Handle numbered menu responses
      if (msg === '1') { session.step = 'offers'; return handleMessage(phone, 'offers'); }
      if (msg === '2') { session.step = 'spin';   return handleMessage(phone, 'spin'); }
      if (msg === '3') { session.step = 'refer';  return handleMessage(phone, 'refer'); }
      if (msg === '4') {
        setStep(phone, 'menu');
        return `Order karne ke liye 🛵\n\n📱 Swiggy: [link coming soon]\n📱 Zomato: [link coming soon]\n\nLinks opening ke baad add ho jaayenge! Filhaal waitlist mein bane rahein. 🍔`;
      }
      if (msg === '5') {
        setStep(phone, 'feedback');
        return `Aapka feedback bahut zaroori hai hamare liye! ⭐\n\nKripya 1 se 5 star dein aur kuch likhein agar chahein.\n(Jaise: "5 - Bahut achha tha, zaroor aayenge!")`;
      }
      if (msg === '6') {
        setStep(phone, 'chat');
        return `Bilkul! Kya poochna tha? 😊\nHum yahan hain — koi bhi sawaal poochh sakte hain.`;
      }

      // Feedback handler
      if (session.step === 'feedback') {
        setStep(phone, 'menu');
        const name = customers[phone]?.name || 'aap';
        return `Shukriya ${name}! Aapka feedback note kar liya. ⭐\n\nYahi support hamare liye bahut kuch hai. Milte hain outlet pe! 🍔\n\n"Menu" likhein wapas jaane ke liye.`;
      }

      // Free chat with AI
      if (session.step === 'chat') {
        const systemPrompt = `You are the friendly WhatsApp agent for "The Burger Company" — Ballia's first proper burger restaurant. 
Respond in Hinglish (mix of Hindi and English). Keep responses warm, professional but not stiff — like a good host. 
Keep replies short (max 3-4 lines). 
If asked about menu/prices, say they will be announced soon. 
If asked about location, say Ballia, UP — exact address coming soon.
If asked about opening date, say very soon and to stay tuned.
End with offering to help with something else.`;
        const reply = await getAIReply(systemPrompt, message, session.history);
        session.history.push({ role: 'user', content: message });
        session.history.push({ role: 'assistant', content: reply });
        if (session.history.length > 10) session.history = session.history.slice(-10);
        return reply;
      }

      // Default fallback
      setStep(phone, 'menu');
      return `Samajh nahi aaya 😊 "Menu" likhein options dekhne ke liye, ya seedha poochh lein kya chahiye!`;
    }
  }
}

// ─── WEBHOOK VERIFICATION ────────────────────────────────────────────────────
app.get('/webhook', (req, res) => {
  const mode      = req.query['hub.mode'];
  const token     = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === VERIFY_TOKEN) {
    console.log('Webhook verified!');
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

// ─── INCOMING MESSAGES ───────────────────────────────────────────────────────
app.post('/webhook', async (req, res) => {
  res.sendStatus(200); // respond fast so Meta doesn't retry

  try {
    const entry   = req.body?.entry?.[0];
    const changes = entry?.changes?.[0];
    const value   = changes?.value;
    const msgs    = value?.messages;
    if (!msgs || msgs.length === 0) return;

    const msg   = msgs[0];
    const phone = msg.from;
    const text  = msg.text?.body || '';
    if (!text) return;

    console.log(`[${phone}] → ${text}`);
    const reply = await handleMessage(phone, text);
    if (reply) {
      await sendMessage(phone, reply);
      console.log(`[${phone}] ← ${reply.slice(0, 60)}...`);
    }
  } catch (err) {
    console.error('Webhook error:', err);
  }
});

// ─── ADMIN ENDPOINTS ─────────────────────────────────────────────────────────
// Broadcast to all customers
app.post('/broadcast', async (req, res) => {
  const { message, secret } = req.body;
  if (secret !== process.env.ADMIN_SECRET) return res.status(401).json({ error: 'Unauthorized' });
  if (!message) return res.status(400).json({ error: 'Message required' });

  const phones = Object.keys(customers);
  let sent = 0;
  for (const phone of phones) {
    try {
      await sendMessage(phone, message);
      sent++;
      await new Promise(r => setTimeout(r, 200)); // rate limit
    } catch (e) {
      console.error(`Failed to send to ${phone}:`, e);
    }
  }
  res.json({ success: true, sent, total: phones.length });
});

// View waitlist
app.get('/waitlist', (req, res) => {
  const secret = req.query.secret;
  if (secret !== process.env.ADMIN_SECRET) return res.status(401).json({ error: 'Unauthorized' });
  res.json({ count: waitlist.length, customers: waitlist });
});

// View all customers
app.get('/customers', (req, res) => {
  const secret = req.query.secret;
  if (secret !== process.env.ADMIN_SECRET) return res.status(401).json({ error: 'Unauthorized' });
  res.json({ count: Object.keys(customers).length, customers });
});

// Health check
app.get('/', (req, res) => res.json({ status: 'The Burger Company Agent is running 🍔' }));

// ─── START ───────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`🍔 Burger Company Agent running on port ${PORT}`));
