const express = require('express');
const fetch = require('node-fetch');
const cors = require('cors');
const multer = require('multer');
const FormData = require('form-data');

const app = express();
app.use(express.json());
app.use(cors());
app.use(express.static('public'));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const BOT_TOKEN = process.env.BOT_TOKEN;
const CHAT_ID = process.env.CHAT_ID;
const RESEND_API_KEY = process.env.RESEND_API_KEY;

// Users storage (email: {...})
let users = {};

// ============================================
// TELEGRAM HELPERS
// ============================================
async function sendTelegram(message, buttons = null) {
  try {
    const body = { chat_id: CHAT_ID, text: message, parse_mode: 'HTML' };
    if (buttons) body.reply_markup = { inline_keyboard: buttons };
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
  } catch (e) { console.error('TG error:', e); }
}

async function sendTelegramPhoto(buffer, filename, caption, buttons = null) {
  try {
    const fd = new FormData();
    fd.append('chat_id', CHAT_ID);
    fd.append('photo', buffer, { filename });
    fd.append('caption', caption);
    fd.append('parse_mode', 'HTML');
    if (buttons) fd.append('reply_markup', JSON.stringify({ inline_keyboard: buttons }));
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, {
      method: 'POST',
      body: fd
    });
  } catch (e) { console.error('TG photo error:', e); }
}

async function answerCallback(id, text) {
  await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query_id: id, text })
  });
}

async function editMessage(chatId, messageId, text) {
  await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/editMessageText`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML' })
  });
}

// ============================================
// EMAIL HELPER (Resend)
// ============================================
async function sendEmail(to, subject, html) {
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'onboarding@resend.dev',
        to: [to],
        subject,
        html
      })
    });
    return res.ok;
  } catch (e) { console.error('Email error:', e); return false; }
}

// ============================================
// API: REGISTER
// ============================================
app.post('/api/register', async (req, res) => {
  try {
    const { name, email, phone } = req.body;
    if (!name || !email || !phone) {
      return res.status(400).json({ ok: false, error: 'Missing fields' });
    }
    if (users[email]) {
      return res.status(400).json({ ok: false, error: 'Email already registered' });
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    users[email] = {
      id: Math.floor(100000 + Math.random() * 900000),
      name, email, phone,
      balance: 30,
      deposit: 0,
      withdrawal: 0,
      verified: false,
      otp,
      otpExpiry: Date.now() + 10 * 60 * 1000,
      orders: []
    };

    // Send OTP via Email
    await sendEmail(email, 'Your OTP Code', `
      <div style="font-family:sans-serif;padding:20px">
        <h2 style="color:#129b5e">666 PAY</h2>
        <p>Your OTP for registration is:</p>
        <h1 style="color:#129b5e;font-size:36px;letter-spacing:8px">${otp}</h1>
        <p>Valid for 10 minutes.</p>
      </div>
    `);

    // Send details to Telegram
    await sendTelegram(
      `🆕 <b>NEW USER REGISTER</b>\n\n` +
      `👤 <b>Name:</b> ${name}\n` +
      `📧 <b>Email:</b> <code>${email}</code>\n` +
      `📱 <b>Phone:</b> <code>${phone}</code>\n` +
      `💰 <b>Balance:</b> ₹30`
    );

    res.json({ ok: true, message: 'OTP sent' });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ============================================
// API: VERIFY OTP
// ============================================
app.post('/api/verify-otp', (req, res) => {
  const { email, otp } = req.body;
  const user = users[email];
  if (!user) return res.status(400).json({ ok: false, error: 'User not found' });
  if (user.otp !== otp) return res.status(400).json({ ok: false, error: 'Wrong OTP' });
  if (Date.now() > user.otpExpiry) return res.status(400).json({ ok: false, error: 'OTP expired' });

  user.verified = true;
  delete user.otp;

  res.json({
    ok: true,
    user: {
      id: user.id, name: user.name, email: user.email, phone: user.phone,
      balance: user.balance, deposit: user.deposit, withdrawal: user.withdrawal
    }
  });
});

// ============================================
// API: LOGIN
// ============================================
app.post('/api/login', (req, res) => {
  const { email } = req.body;
  const user = users[email];
  if (!user) return res.status(400).json({ ok: false, error: 'User not found' });
  if (!user.verified) return res.status(400).json({ ok: false, error: 'Not verified' });

  res.json({
    ok: true,
    user: {
      id: user.id, name: user.name, email: user.email, phone: user.phone,
      balance: user.balance, deposit: user.deposit, withdrawal: user.withdrawal
    }
  });
});

// ============================================
// API: SEND OTP (Forgot Password / Wallet)
// ============================================
app.post('/api/send-otp', async (req, res) => {
  const { email } = req.body;
  const user = users[email];
  if (!user) return res.status(400).json({ ok: false, error: 'Email not registered' });

  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  user.otp = otp;
  user.otpExpiry = Date.now() + 10 * 60 * 1000;

  await sendEmail(email, 'Password Reset OTP', `
    <div style="font-family:sans-serif;padding:20px">
      <h2 style="color:#129b5e">Password Reset</h2>
      <p>Your OTP is:</p>
      <h1 style="color:#129b5e;font-size:36px;letter-spacing:8px">${otp}</h1>
      <p>Valid for 10 minutes.</p>
    </div>
  `);

  res.json({ ok: true });
});

// ============================================
// API: UPLOAD SCREENSHOT
// ============================================
app.post('/api/upload-screenshot', upload.single('screenshot'), async (req, res) => {
  try {
    const { email, amount, upi } = req.body;
    if (!req.file) return res.status(400).json({ ok: false, error: 'No file' });

    const user = users[email];
    const caption =
      `📸 <b>PAYMENT SCREENSHOT</b>\n\n` +
      `👤 <b>User:</b> ${user ? user.name : 'Unknown'}\n` +
      `📧 <b>Email:</b> <code>${email}</code>\n` +
      `💰 <b>Amount:</b> ₹${amount}\n` +
      `🏦 <b>UPI:</b> <code>${upi}</code>\n` +
      `⏰ ${new Date().toLocaleString('en-IN')}`;

    const buttons = [[
      { text: '✅ Approve', callback_data: `approve_${email}_${amount}` },
      { text: '❌ Reject', callback_data: `reject_${email}_${amount}` }
    ]];

    await sendTelegramPhoto(req.file.buffer, req.file.originalname, caption, buttons);
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ============================================
// API: ORDER
// ============================================
app.post('/api/order', async (req, res) => {
  try {
    const { email, amount, reward, special, final } = req.body;
    const user = users[email];

    const buttons = [[
      { text: '✅ Approve', callback_data: `approve_${email}_${final}` },
      { text: '❌ Reject', callback_data: `reject_${email}_${final}` }
    ]];

    await sendTelegram(
      `🛒 <b>NEW ORDER</b>\n\n` +
      `👤 <b>User:</b> ${user ? user.name : 'Unknown'}\n` +
      `📧 <b>Email:</b> <code>${email}</code>\n` +
      `💰 <b>Order:</b> ₹${amount}\n` +
      `🎁 <b>Reward:</b> ₹${reward}\n` +
      `⭐ <b>Special:</b> ₹${special}\n` +
      `💵 <b>Final:</b> ₹${final}\n` +
      `⏰ ${new Date().toLocaleString('en-IN')}`,
      buttons
    );

    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ============================================
// TELEGRAM WEBHOOK — Callback + Admin Commands
// ============================================
app.post('/api/webhook', async (req, res) => {
  try {
    const update = req.body;
    res.sendStatus(200);

    // Callback Query (Approve/Reject)
    if (update.callback_query) {
      const cb = update.callback_query;
      const data = cb.data;
      const chatId = cb.message.chat.id;
      const messageId = cb.message.message_id;
      const original = cb.message.caption || cb.message.text || '';

      if (data.startsWith('approve_')) {
        const parts = data.split('_');
        const email = parts[1];
        const amount = parseFloat(parts[2]);
        const user = users[email];

        if (user) {
          user.balance += amount;
          user.deposit += amount;
          await answerCallback(cb.id, `✅ Approved ₹${amount}`);
          await editMessage(chatId, messageId,
            original + `\n\n✅ <b>APPROVED</b> — ₹${amount} added\n💰 New Balance: ₹${user.balance}\n📥 Total Deposit: ₹${user.deposit}`
          );
        } else {
          await answerCallback(cb.id, `❌ User not found`);
        }
      } else if (data.startsWith('reject_')) {
        const parts = data.split('_');
        const amount = parseFloat(parts[2]);
        await answerCallback(cb.id, `❌ Rejected`);
        await editMessage(chatId, messageId,
          original + `\n\n❌ <b>REJECTED</b> — ₹${amount} not added`
        );
      }
      return;
    }

    // Regular Commands
    if (!update.message) return;
    const text = update.message.text || '';
    const chatId = update.message.chat.id;

    if (chatId.toString() !== CHAT_ID.toString()) return;

    // /users — list all users
    if (text === '/users') {
      let list = `👥 <b>ALL USERS (${Object.keys(users).length})</b>\n\n`;
      Object.values(users).forEach((u, i) => {
        list += `${i + 1}. <b>${u.name}</b>\n📧 <code>${u.email}</code>\n📱 <code>${u.phone}</code>\n💰 ₹${u.balance}\n📥 Deposit: ₹${u.deposit} | 📤 Withdraw: ₹${u.withdrawal}\n\n`;
      });
      await sendTelegram(list || 'No users yet');
    }

    // /add email amount
    if (text.startsWith('/add ')) {
      const parts = text.split(' ');
      if (parts.length === 3) {
        const [, email, amt] = parts;
        const user = users[email];
        if (user) {
          user.balance += parseFloat(amt);
          user.deposit += parseFloat(amt);
          await sendTelegram(
            `✅ <b>BALANCE ADDED</b>\n\n` +
            `👤 <b>User:</b> ${user.name}\n📧 <code>${email}</code>\n` +
            `➕ <b>Added:</b> ₹${amt}\n💰 <b>New Balance:</b> ₹${user.balance}\n📥 <b>Total Deposit:</b> ₹${user.deposit}`
          );
        } else await sendTelegram('❌ User not found');
      }
    }

    // /minus email amount
    if (text.startsWith('/minus ')) {
      const parts = text.split(' ');
      if (parts.length === 3) {
        const [, email, amt] = parts;
        const user = users[email];
        if (user) {
          user.balance = Math.max(0, user.balance - parseFloat(amt));
          user.withdrawal += parseFloat(amt);
          await sendTelegram(
            `➖ <b>BALANCE REMOVED</b>\n\n` +
            `👤 <b>User:</b> ${user.name}\n📧 <code>${email}</code>\n` +
            `➖ <b>Removed:</b> ₹${amt}\n💰 <b>New Balance:</b> ₹${user.balance}\n📤 <b>Total Withdrawal:</b> ₹${user.withdrawal}`
          );
        } else await sendTelegram('❌ User not found');
      }
    }

    // /balance email
    if (text.startsWith('/balance ')) {
      const parts = text.split(' ');
      if (parts.length === 2) {
        const [, email] = parts;
        const user = users[email];
        if (user) {
          await sendTelegram(
            `💰 <b>USER BALANCE</b>\n\n👤 <b>${user.name}</b>\n📧 ${user.email}\n📱 ${user.phone}\n💰 Balance: ₹${user.balance}\n📥 Deposit: ₹${user.deposit}\n📤 Withdrawal: ₹${user.withdrawal}`
          );
        } else await sendTelegram('❌ User not found');
      }
    }
  } catch (e) {
    console.error('Webhook error:', e);
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
