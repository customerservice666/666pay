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

let users = {};

async function sendTelegram(message, buttons = null, chatId = null) {
  try {
    const body = { chat_id: chatId || CHAT_ID, text: message, parse_mode: 'HTML' };
    if (buttons) body.reply_markup = { inline_keyboard: buttons };
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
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
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, { method: 'POST', body: fd });
  } catch (e) { console.error('TG photo error:', e); }
}

async function answerCallback(id, text) {
  await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerCallbackQuery`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query_id: id, text })
  });
}

async function editMessage(chatId, messageId, text) {
  await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/editMessageText`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML' })
  });
}

// REGISTER
app.post('/api/register', async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;
    if (!name || !email || !phone || !password) return res.status(400).json({ ok: false, error: 'Missing fields' });
    if (users[email]) return res.status(400).json({ ok: false, error: 'Email already registered' });

    const id = Math.floor(100000 + Math.random() * 900000);
    users[email] = { id, name, email, phone, password, balance: 30, deposit: 0, withdrawal: 0, orders: [], pendingOrders: [], tools: [] };

    await sendTelegram(
      `🆕 <b>NEW USER REGISTER</b>\n\n🆔 <b>ID:</b> <code>${id}</code>\n👤 <b>Name:</b> ${name}\n📧 <b>Email:</b> <code>${email}</code>\n📱 <b>Phone:</b> <code>${phone}</code>\n🔑 <b>Password:</b> <code>${password}</code>\n💰 <b>Balance:</b> ₹30`
    );
    res.json({ ok: true, user: { id, name, email, phone, balance: 30, deposit: 0, withdrawal: 0 } });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// LOGIN
app.post('/api/login', (req, res) => {
  const { emailOrPhone, password } = req.body;
  if (!emailOrPhone || !password) return res.status(400).json({ ok: false, error: 'Missing fields' });
  const user = Object.values(users).find(u => u.email === emailOrPhone || u.phone === emailOrPhone);
  if (!user) return res.status(400).json({ ok: false, error: 'User not found' });
  if (user.password !== password) return res.status(400).json({ ok: false, error: 'Wrong password' });

  res.json({
    ok: true,
    user: { id: user.id, name: user.name, email: user.email, phone: user.phone, balance: user.balance, deposit: user.deposit, withdrawal: user.withdrawal, pendingOrders: user.pendingOrders || [], tools: user.tools || [] }
  });
});

// SEND OTP
app.post('/api/send-otp', async (req, res) => {
  const { email } = req.body;
  const user = Object.values(users).find(u => u.email === email);
  if (!user) return res.status(400).json({ ok: false, error: 'Email not registered' });

  const otp = Math.floor(100000 + Math.random() * 900000).toString();
  user.otp = otp;
  user.otpExpiry = Date.now() + 10 * 60 * 1000;

  if (user.chatId) {
    await sendTelegram(`🔑 <b>OTP for ${user.name}</b>\n📧 ${email}\n🔑 <code>${otp}</code>\n⏰ 10 min valid`, null, user.chatId);
    res.json({ ok: true, message: 'OTP sent to Telegram' });
  } else {
    await sendTelegram(`🔑 <b>OTP Request (Bot Start Needed)</b>\n📧 ${email}\n🔑 <code>${otp}</code>\n\n⚠️ User ne bot start nahi kiya`);
    res.json({ ok: true, message: 'OTP sent to admin', needsBotStart: true });
  }
});

// VERIFY OTP
app.post('/api/verify-otp', (req, res) => {
  const { email, otp } = req.body;
  const user = Object.values(users).find(u => u.email === email);
  if (!user) return res.status(400).json({ ok: false, error: 'User not found' });
  if (user.otp !== otp) return res.status(400).json({ ok: false, error: 'Wrong OTP' });
  if (Date.now() > user.otpExpiry) return res.status(400).json({ ok: false, error: 'OTP expired' });
  user.otp = null;
  res.json({ ok: true });
});

// RESET PASSWORD
app.post('/api/reset-password', (req, res) => {
  const { email, newPassword } = req.body;
  const user = Object.values(users).find(u => u.email === email);
  if (!user) return res.status(400).json({ ok: false, error: 'User not found' });
  user.password = newPassword;
  res.json({ ok: true });
});

// SAVE TOOL
app.post('/api/save-tool', (req, res) => {
  const { email, toolName, phone, upi } = req.body;
  const user = users[email];
  if (!user) return res.status(400).json({ ok: false, error: 'User not found' });

  const newTool = { name: toolName, phone, upi, status: 'Enabled', addedAt: new Date().toISOString() };
  user.tools = user.tools || [];
  user.tools.push(newTool);

  sendTelegram(
    `💳 <b>NEW WALLET ADDED</b>\n\n👤 ${user.name}\n📧 <code>${email}</code>\n🏦 ${toolName}\n📱 <code>${phone}</code>\n🏧 <code>${upi}</code>`
  );
  res.json({ ok: true, tools: user.tools });
});

// UPLOAD SCREENSHOT
app.post('/api/upload-screenshot', upload.single('screenshot'), async (req, res) => {
  const { email, amount, utr } = req.body;
  if (!req.file) return res.status(400).json({ ok: false, error: 'No file' });
  const user = users[email];

  const amt = parseFloat(amount);
  const bonus = amt * 0.045 + amt * 0.006;
  const total = amt + bonus;

  const caption =
    `📸 <b>PAYMENT SCREENSHOT</b>\n\n👤 ${user ? user.name : 'Unknown'}\n📧 <code>${email}</code>\n💰 ₹${amount}\n🎁 Bonus: ₹${bonus.toFixed(2)}\n💵 Total: ₹${total.toFixed(2)}\n🔢 <b>UTR:</b> <code>${utr || 'Not provided'}</code>\n⏰ ${new Date().toLocaleString('en-IN')}`;

  const buttons = [[
    { text: '✅ Approve', callback_data: `approve_${email}_${total.toFixed(2)}` },
    { text: '❌ Reject', callback_data: `reject_${email}_${total.toFixed(2)}` }
  ]];

  await sendTelegramPhoto(req.file.buffer, req.file.originalname, caption, buttons);

  if (user) {
    user.pendingOrders = user.pendingOrders || [];
    user.pendingOrders.push({ amount: amt, bonus, total, status: 'pending', utr: utr || '', time: new Date().toISOString() });
  }
  res.json({ ok: true });
});

// ORDER
app.post('/api/order', async (req, res) => {
  const { email, amount, reward, special, final } = req.body;
  const user = users[email];
  const bonus = parseFloat(reward || 0) + parseFloat(special || 0);
  const total = parseFloat(final || amount);

  const buttons = [[
    { text: '✅ Approve', callback_data: `approve_${email}_${total}` },
    { text: '❌ Reject', callback_data: `reject_${email}_${total}` }
  ]];

  await sendTelegram(
    `🛒 <b>NEW ORDER</b>\n\n👤 ${user ? user.name : 'Unknown'}\n📧 <code>${email}</code>\n💰 Order: ₹${amount}\n🎁 Bonus: ₹${bonus}\n💵 Total: ₹${total}\n⏰ ${new Date().toLocaleString('en-IN')}`,
    buttons
  );

  if (user) {
    user.pendingOrders = user.pendingOrders || [];
    user.pendingOrders.push({ amount: parseFloat(amount), bonus, total, status: 'pending', time: new Date().toISOString() });
  }
  res.json({ ok: true });
});

// PENDING ORDERS
app.post('/api/pending', (req, res) => {
  const { email } = req.body;
  const user = Object.values(users).find(u => u.email === email);
  if (!user) return res.status(400).json({ ok: false, error: 'User not found' });
  res.json({ ok: true, pending: user.pendingOrders || [] });
});

// WEBHOOK
app.post('/api/webhook', async (req, res) => {
  try {
    const update = req.body;
    res.sendStatus(200);

    // /start
    if (update.message && update.message.text && update.message.text.startsWith('/start')) {
      const chatId = update.message.chat.id;
      const email = update.message.text.split(' ')[1];

      if (email && users[email]) {
        users[email].chatId = chatId;
        await sendTelegram(`✅ <b>Account Linked!</b>\n\n📧 ${email}\n👤 ${users[email].name}\n\nAb aap OTP Telegram pe receive karenge.`, null, chatId);
        if (users[email].otp) await sendTelegram(`🔑 <b>Aapka OTP:</b> <code>${users[email].otp}</code>`, null, chatId);
      } else {
        await sendTelegram(`👋 <b>Welcome to 666 PAY!</b>\n\nChat ID: <code>${chatId}</code>`, null, chatId);
      }
      return;
    }

    // CALLBACK
    if (update.callback_query) {
      const cb = update.callback_query;
      const data = cb.data;
      const chatId = cb.message.chat.id;
      const messageId = cb.message.message_id;
      const original = cb.message.caption || cb.message.text || '';

      if (data.startsWith('approve_')) {
        const parts = data.split('_');
        const amount = parseFloat(parts.pop());
        const email = parts.slice(1).join('_');
        const user = users[email];

        if (user) {
          user.balance += amount;
          user.deposit += amount;
          user.withdrawal = user.withdrawal || 0;
          if (user.pendingOrders && user.pendingOrders.length > 0) user.pendingOrders.shift();
          await answerCallback(cb.id, `✅ Approved ₹${amount}`);
          await editMessage(chatId, messageId, original + `\n\n✅ <b>APPROVED</b> — ₹${amount} added\n💰 Balance: ₹${user.balance}\n📥 Deposit: ₹${user.deposit}`);
        } else await answerCallback(cb.id, `❌ User not found`);
      } else if (data.startsWith('reject_')) {
        const parts = data.split('_');
        const amount = parseFloat(parts.pop());
        const email = parts.slice(1).join('_');
        const user = users[email];
        if (user && user.pendingOrders && user.pendingOrders.length > 0) user.pendingOrders.shift();
        await answerCallback(cb.id, `❌ Rejected`);
        await editMessage(chatId, messageId, original + `\n\n❌ <b>REJECTED</b> — ₹${amount} not added`);
      } else if (data === 'admin_users') {
        let list = `👥 <b>ALL USERS (${Object.keys(users).length})</b>\n\n`;
        Object.values(users).forEach((u, i) => {
          list += `${i + 1}. <b>${u.name}</b>\n📧 <code>${u.email}</code>\n📱 <code>${u.phone}</code>\n💰 ₹${u.balance}\n📥 ₹${u.deposit} | 📤 ₹${u.withdrawal}\n⏳ Pending: ${(u.pendingOrders || []).length}\n\n`;
        });
        await sendTelegram(list || 'No users yet', null, chatId);
        await answerCallback(cb.id, 'Users loaded');
      } else if (data === 'admin_pending') {
        let pending = '⏳ <b>PENDING ORDERS</b>\n\n';
        let found = false;
        Object.values(users).forEach(u => {
          (u.pendingOrders || []).forEach(o => {
            found = true;
            pending += `👤 ${u.name} (${u.email})\n💰 Total: ₹${o.total}\n🔢 UTR: ${o.utr || 'N/A'}\n\n`;
          });
        });
        await sendTelegram(found ? pending : '✅ No pending orders', null, chatId);
        await answerCallback(cb.id, 'Pending loaded');
      } else if (data === 'admin_add') {
        await sendTelegram('➕ <b>Add Balance Format:</b>\n<code>/add email amount</code>\nExample: <code>/add test@gmail.com 500</code>', null, chatId);
        await answerCallback(cb.id, 'Format sent');
      } else if (data === 'admin_minus') {
        await sendTelegram('➖ <b>Minus Balance Format:</b>\n<code>/minus email amount</code>\nExample: <code>/minus test@gmail.com 100</code>', null, chatId);
        await answerCallback(cb.id, 'Format sent');
      } else if (data === 'admin_status') {
        await sendTelegram(`🟢 <b>Bot Online</b>\n👥 Users: ${Object.keys(users).length}\n⏰ ${new Date().toLocaleString('en-IN')}`, null, chatId);
        await answerCallback(cb.id, 'Status');
      }
      return;
    }

    // ADMIN COMMANDS
    if (!update.message) return;
    const text = update.message.text || '';
    const chatId = update.message.chat.id;
    if (chatId.toString() !== CHAT_ID.toString()) return;

    if (text === '/admin') {
      const panel = `🛠 <b>666 PAY ADMIN PANEL</b>\n\nSelect an option:`;
      const buttons = [
        [{ text: '👥 All Users', callback_data: 'admin_users' }],
        [{ text: '⏳ Pending Orders', callback_data: 'admin_pending' }],
        [{ text: '➕ Add Balance', callback_data: 'admin_add' }],
        [{ text: '➖ Minus Balance', callback_data: 'admin_minus' }],
        [{ text: '📊 Bot Status', callback_data: 'admin_status' }]
      ];
      await sendTelegram(panel, buttons, chatId);
      return;
    }

    if (text === '/users') {
      let list = `👥 <b>ALL USERS (${Object.keys(users).length})</b>\n\n`;
      Object.values(users).forEach((u, i) => {
        list += `${i + 1}. <b>${u.name}</b>\n📧 <code>${u.email}</code>\n📱 <code>${u.phone}</code>\n💰 ₹${u.balance}\n📥 ₹${u.deposit} | 📤 ₹${u.withdrawal}\n⏳ Pending: ${(u.pendingOrders || []).length}\n\n`;
      });
      await sendTelegram(list || 'No users yet', null, chatId);
    }

    if (text.startsWith('/add ')) {
      const [, email, amt] = text.split(' ');
      const user = Object.values(users).find(u => u.email === email || u.phone === email);
      if (user) {
        user.balance += parseFloat(amt);
        user.deposit += parseFloat(amt);
        await sendTelegram(`✅ ₹${amt} added to ${user.name}\n💰 Balance: ₹${user.balance}\n📥 Deposit: ₹${user.deposit}`);
      } else await sendTelegram('❌ User not found');
    }

    if (text.startsWith('/minus ')) {
      const [, email, amt] = text.split(' ');
      const user = Object.values(users).find(u => u.email === email || u.phone === email);
      if (user) {
        user.balance = Math.max(0, user.balance - parseFloat(amt));
        user.withdrawal = (user.withdrawal || 0) + parseFloat(amt);
        await sendTelegram(`➖ ₹${amt} removed from ${user.name}\n💰 Balance: ₹${user.balance}\n📤 Withdrawal: ₹${user.withdrawal}`);
      } else await sendTelegram('❌ User not found');
    }

    if (text.startsWith('/balance ')) {
      const [, email] = text.split(' ');
      const user = Object.values(users).find(u => u.email === email || u.phone === email);
      if (user) {
        await sendTelegram(`💰 <b>${user.name}</b>\n📧 ${user.email}\n📱 ${user.phone}\n💰 Balance: ₹${user.balance}\n📥 Deposit: ₹${user.deposit}\n📤 Withdrawal: ₹${user.withdrawal}`);
      } else await sendTelegram('❌ User not found');
    }
  } catch (e) { console.error(e); }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
