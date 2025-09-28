import { createClient } from "@supabase/supabase-js";
import TelegramBot from "node-telegram-bot-api";

// Init Supabase
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

// Create bot (no polling – we’ll use webhook)
const bot = new TelegramBot(process.env.TELEGRAM_TOKEN);

// Webhook handler (Vercel entry point)
export default async function handler(req, res) {
  try {
    if (req.method === "POST") {
      await bot.processUpdate(req.body);
      return res.status(200).send("OK");
    }
    return res.status(200).send("Bot running");
  } catch (err) {
    console.error("Webhook error:", err);
    return res.status(500).send("Error");
  }
}

// Inline keyboard (buttons)
const keyboard = {
  reply_markup: {
    keyboard: [
      ["上班", "下班"],
      ["吃饭", "上厕所", "抽烟"],
      ["回座", "统计"]
    ],
    resize_keyboard: true,
    one_time_keyboard: false
  }
};

// Track active sessions in memory
let activeSessions = {};

// Commands
bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  const userId = String(msg.from.id);
  const username = msg.from.first_name;
  const text = msg.text?.trim();

  if (!text) return;

  // Start activity
  if (["上班", "下班", "吃饭", "上厕所", "抽烟"].includes(text)) {
    activeSessions[userId] = { action: text, start: new Date() };

    await bot.sendMessage(
      chatId,
      `✅ ${username} 开始【${text}】`,
      keyboard
    );
  }

  // End activity
  else if (text === "回座") {
    if (!activeSessions[userId]) {
      await bot.sendMessage(chatId, "⚠️ 还没有开始任何活动！", keyboard);
      return;
    }

    const { action, start } = activeSessions[userId];
    const end = new Date();
    const durationSec = Math.floor((end - start) / 1000);

    // Save activity
    await supabase.from("activities").insert({
      user_id: userId,
      username,
      action,
      start_time: start.toISOString(),
      end_time: end.toISOString(),
      duration_seconds: durationSec
    });

    // Update daily totals
    const today = new Date().toISOString().slice(0, 10);
    const { data: existing } = await supabase
      .from("daily_totals")
      .select("*")
      .eq("user_id", userId)
      .eq("date", today)
      .single();

    if (existing) {
      await supabase
        .from("daily_totals")
        .update({
          total_seconds: existing.total_seconds + durationSec,
          activity_count: existing.activity_count + 1
        })
        .eq("id", existing.id);
    } else {
      await supabase.from("daily_totals").insert({
        user_id: userId,
        date: today,
        total_seconds: durationSec,
        activity_count: 1
      });
    }

    delete activeSessions[userId];

    await bot.sendMessage(
      chatId,
      `🛑 ${username} 结束【${action}】\n时长: ${durationSec} 秒`,
      keyboard
    );
  }

  // Show daily stats
  else if (text === "统计") {
    const today = new Date().toISOString().slice(0, 10);
    const { data } = await supabase
      .from("daily_totals")
      .select("*")
      .eq("user_id", userId)
      .eq("date", today)
      .single();

    if (!data) {
      await bot.sendMessage(chatId, "📊 今天还没有记录。", keyboard);
    } else {
      await bot.sendMessage(
        chatId,
        `📊 今日统计:\n次数: ${data.activity_count}\n总时长: ${Math.floor(
          data.total_seconds / 60
        )} 分钟`,
        keyboard
      );
    }
  }
});
