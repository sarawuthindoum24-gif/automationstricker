// =========================================================================
// CONFIGURATION (ส่วนตั้งค่าระบบ Messaging API)
// =========================================================================
const LINE_CHANNEL_ACCESS_TOKEN = "ใส่_CHANNEL_ACCESS_TOKEN_ของคุณที่นี่";
const LINE_TARGET_ID = "ใส่_USER_ID_หรือ_GROUP_ID_ของคุณที่นี่";
const LINE_TEXT_CHUNK_LIMIT = 4500; // LINE text message limit is 5,000 chars; keep buffer for safety

// เวลาเปิดทำการหุ้นสหรัฐตามเวลาไทย: 20:30 - 03:00
const THAI_TIMEZONE_OFFSET_HOURS = 7;
const US_MARKET_OPEN_MINUTE_OF_DAY = (20 * 60) + 30;
const US_MARKET_CLOSE_MINUTE_OF_DAY = 3 * 60;
const TRIGGER_MATCH_WINDOW_MINUTES = 30;

// เปอร์เซ็นต์ส่วนลดจากแนวรับ S1 สำหรับตั้งซื้อไม้แรก (0.10 = ลดลงจากแนวรับอีก 10%)
const FIRST_ENTRY_DISCOUNT = 0.10;

// เกณฑ์ประเมินพื้นฐานเพิ่มเติม 5 มิติ
const FUNDAMENTAL_RULES = {
  minGrowthRate: 0.05,        // ธุรกิจควรโตอย่างน้อย 5% YoY หรือ earnings growth เป็นบวก
  minProfitMargin: 0.05,      // กำไรสุทธิอย่างน้อย 5%
  maxDebtToEquity: 150,       // หนี้ต่อทุนไม่เกิน 150%
  maxForwardPE: 35,           // Forward P/E ไม่เกิน 35 เท่า จึงถือว่าไม่แพงมาก
  minUpsideToTarget: 0.05,    // ราคาเป้าหมายเฉลี่ยควรมี upside อย่างน้อย 5%
  riskDropPercent: 0.20       // ทดสอบใจ: ถ้าราคาลง 20% ยังรับแผนได้ไหม
};

// รายชื่อหุ้น 17 รายการตามลิสต์ของคุณ
const TICKERS = [
  "NVDA", "VOO", "QQQM", "GOOGL", "TSM",
  "JEPQ", "ASTS", "MU", "AMD", "RKLB",
  "NBIS", "MSFT", "AMZN", "SMH", "AAPL",
  "TSLA", "XSD"
];

// =========================================================================
// 1. WEB APP INTERFACE (ฟังก์ชันสำหรับเปิดผ่านลิงก์ Web App)
// =========================================================================
function doGet(e) {
  try {
    sendStockSummary("⚡ [Web App Trigger] รายงานหุ้นด่วน (ตรวจสอบสัญญาณซื้อ-ขาย)");
    return ContentService.createTextOutput("✅ สำเร็จ: ระบบได้ตรวจสอบราคาและส่งแจ้งเตือนเข้า LINE เรียบร้อยแล้ว!");
  } catch (err) {
    return ContentService.createTextOutput("❌ เกิดข้อผิดพลาด: " + err.toString());
  }
}

// =========================================================================
// 2. AUTOMATED TIMING LOGIC (ระบบตรวจสอบเวลาออโต้รายชั่วโมง)
// =========================================================================
function mainStockTracker() {
  const localTime = getThaiLocalTime(new Date());
  const hour = localTime.getHours();
  const minute = localTime.getMinutes();

  if (isWithinTriggerWindow(hour, minute, US_MARKET_OPEN_MINUTE_OF_DAY)) {
    sendStockSummary("📊 [ตลาดสหรัฐเปิด 20:30] รายงานความเคลื่อนไหวช่วงเปิดตลาด");
    return;
  }

  if (isWithinTriggerWindow(hour, minute, US_MARKET_CLOSE_MINUTE_OF_DAY)) {
    sendStockSummary("🏁 [ตลาดสหรัฐปิด 03:00] รายงานผลประกอบการประจำวัน");
    return;
  }

  if (isUsMarketOpenThaiTime(hour, minute)) {
    sendStockSummary(`⏰ [อัปเดตระหว่างตลาดสหรัฐเปิด] รอบเวลา ${formatThaiTime(hour, minute)} น.`);
  }
}

// =========================================================================
// 3. DATA FETCHING & CALCULATIONS (ดึงข้อมูลและคำนวณราคาหุ้น)
// =========================================================================
function fetchStockData(ticker) {
  try {
    const chartUrl = "https://query1.finance.yahoo.com/v8/finance/chart/" + ticker + "?range=1y&interval=1d";
    const response = UrlFetchApp.fetch(chartUrl, { muteHttpExceptions: true });

    if (response.getResponseCode() !== 200) return null;

    const json = JSON.parse(response.getContentText());
    const result = json.chart.result[0];
    const indicators = result.indicators.quote[0];
    const meta = result.meta;
    const closes = compactNumbers(indicators.close);

    if (closes.length < 2) return null;

    const currentPrice = meta.regularMarketPrice || closes[closes.length - 1];
    const len = indicators.close.length;

    const prevHigh = indicators.high[len - 2];
    const prevLow = indicators.low[len - 2];
    const prevClose = indicators.close[len - 2];

    if (!isFiniteNumber(currentPrice) || !isFiniteNumber(prevHigh) || !isFiniteNumber(prevLow) || !isFiniteNumber(prevClose)) {
      return null;
    }

    const pivot = (prevHigh + prevLow + prevClose) / 3;
    const r1 = (2 * pivot) - prevLow;
    const s1 = (2 * pivot) - prevHigh;

    // คำนวณราคาซื้อไม้แรก
    const buyFirstEntry = s1 * (1 - FIRST_ENTRY_DISCOUNT);

    // จัดกลุ่มสถานะตามระดับราคาปัจจุบันเทียบกับเป้าหมาย
    let action = "HOLD";
    let isAlert = false;

    if (currentPrice <= buyFirstEntry) {
      action = "🟢 BUY (ราคาถึงเป้าซื้อไม้แรกแล้ว)";
      isAlert = true; // เปิดสวิตช์แจ้งเตือนด่วนพิเศษ
    } else if (currentPrice >= r1) {
      action = "🔴 SELL (ชนแนวต้าน)";
    } else if (currentPrice <= s1) {
      action = "⏳ WAIT (หลุดแนวรับ รอราคาลงถึงไม้แรก)";
    } else if (currentPrice > pivot) {
      action = "📈 BULLISH";
    } else {
      action = "📉 BEARISH";
    }

    const fundamentals = fetchFundamentalData(ticker);
    const trend = evaluateTrend(currentPrice, closes);
    const checklist = buildInvestmentChecklist({
      currentPrice: currentPrice,
      firstEntry: buyFirstEntry,
      support: s1,
      fundamentals: fundamentals,
      trend: trend
    });

    return {
      price: currentPrice.toFixed(2),
      support: s1.toFixed(2),
      resistance: r1.toFixed(2),
      firstEntry: buyFirstEntry.toFixed(2),
      action: action,
      isAlert: isAlert,
      checklist: checklist
    };
  } catch (e) {
    Logger.log("⚠️ fetchStockData error for " + ticker + ": " + e.toString());
    return null;
  }
}

function fetchFundamentalData(ticker) {
  const modules = [
    "financialData",
    "defaultKeyStatistics",
    "summaryDetail",
    "earningsTrend",
    "price"
  ].join(",");
  const url = "https://query1.finance.yahoo.com/v10/finance/quoteSummary/" + ticker + "?modules=" + modules;

  try {
    const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (response.getResponseCode() !== 200) return {};

    const json = JSON.parse(response.getContentText());
    const result = json.quoteSummary && json.quoteSummary.result && json.quoteSummary.result[0];
    if (!result) return {};

    const financialData = result.financialData || {};
    const keyStats = result.defaultKeyStatistics || {};
    const summaryDetail = result.summaryDetail || {};
    const earningsTrend = result.earningsTrend || {};
    const trend = earningsTrend.trend && earningsTrend.trend[0] ? earningsTrend.trend[0] : {};

    return {
      revenueGrowth: rawNumber(financialData.revenueGrowth),
      earningsGrowth: rawNumber(financialData.earningsGrowth),
      profitMargins: rawNumber(keyStats.profitMargins),
      debtToEquity: rawNumber(financialData.debtToEquity),
      currentRatio: rawNumber(financialData.currentRatio),
      freeCashflow: rawNumber(financialData.freeCashflow),
      forwardPE: rawNumber(summaryDetail.forwardPE),
      trailingPE: rawNumber(summaryDetail.trailingPE),
      priceToBook: rawNumber(keyStats.priceToBook),
      targetMeanPrice: rawNumber(financialData.targetMeanPrice),
      earningsEstimateGrowth: rawNumber(trend.growth)
    };
  } catch (e) {
    Logger.log("⚠️ fetchFundamentalData error for " + ticker + ": " + e.toString());
    return {};
  }
}

function buildInvestmentChecklist(input) {
  const f = input.fundamentals || {};
  const trend = input.trend || {};

  const business = evaluateBusinessGrowth(f);
  const finance = evaluateFinancialStrength(f);
  const valuation = evaluateValuation(input.currentPrice, f);
  const risk = evaluateRiskTolerance(input.currentPrice, input.firstEntry, input.support);

  const score = [business, finance, valuation, trend, risk].filter(item => item.pass).length;

  return {
    score: score,
    maxScore: 5,
    business: business,
    finance: finance,
    valuation: valuation,
    trend: trend,
    risk: risk,
    summary: getChecklistSummary(score)
  };
}

function evaluateBusinessGrowth(f) {
  const revenueGrowth = f.revenueGrowth;
  const earningsGrowth = isFiniteNumber(f.earningsGrowth) ? f.earningsGrowth : f.earningsEstimateGrowth;
  const pass = valueAtLeast(revenueGrowth, FUNDAMENTAL_RULES.minGrowthRate) || valueAtLeast(earningsGrowth, 0);
  const note = "รายได้ " + formatPercentOrNA(revenueGrowth) + " | กำไร " + formatPercentOrNA(earningsGrowth);

  return {
    label: "ธุรกิจโตจริงไหม",
    icon: pass ? "✅" : "⚠️",
    pass: pass,
    note: note
  };
}

function evaluateFinancialStrength(f) {
  const profitOk = valueAtLeast(f.profitMargins, FUNDAMENTAL_RULES.minProfitMargin);
  const debtOk = !isFiniteNumber(f.debtToEquity) || f.debtToEquity <= FUNDAMENTAL_RULES.maxDebtToEquity;
  const cashOk = !isFiniteNumber(f.freeCashflow) || f.freeCashflow >= 0;
  const pass = profitOk && debtOk && cashOk;
  const note = "Margin " + formatPercentOrNA(f.profitMargins) + " | D/E " + formatNumberOrNA(f.debtToEquity) + " | FCF " + formatCompactOrNA(f.freeCashflow);

  return {
    label: "กำไร/หนี้แข็งแรงไหม",
    icon: pass ? "✅" : "⚠️",
    pass: pass,
    note: note
  };
}

function evaluateValuation(currentPrice, f) {
  const pe = isFiniteNumber(f.forwardPE) ? f.forwardPE : f.trailingPE;
  const upside = isFiniteNumber(f.targetMeanPrice) ? ((f.targetMeanPrice - currentPrice) / currentPrice) : null;
  const peOk = !isFiniteNumber(pe) || pe <= FUNDAMENTAL_RULES.maxForwardPE;
  const upsideOk = !isFiniteNumber(upside) || upside >= FUNDAMENTAL_RULES.minUpsideToTarget;
  const pass = peOk && upsideOk;
  const note = "P/E " + formatNumberOrNA(pe) + " | Upside เป้าเฉลี่ย " + formatPercentOrNA(upside);

  return {
    label: "ซื้อแพงไปไหม",
    icon: pass ? "✅" : "⚠️",
    pass: pass,
    note: note
  };
}

function evaluateTrend(currentPrice, closes) {
  const ma50 = movingAverage(closes, 50);
  const ma200 = movingAverage(closes, 200);
  const pass = (!isFiniteNumber(ma50) || currentPrice >= ma50) && (!isFiniteNumber(ma200) || currentPrice >= ma200);
  const note = "MA50 " + formatMoneyOrNA(ma50) + " | MA200 " + formatMoneyOrNA(ma200);

  return {
    label: "ยังอยู่ขาขึ้นไหม",
    icon: pass ? "✅" : "⚠️",
    pass: pass,
    note: note
  };
}

function evaluateRiskTolerance(currentPrice, firstEntry, support) {
  const stressPrice = currentPrice * (1 - FUNDAMENTAL_RULES.riskDropPercent);
  const planPrice = Math.min(firstEntry, support);
  const pass = stressPrice >= planPrice;
  const note = "ถ้าลง 20% = $" + stressPrice.toFixed(2) + " | แผนรับต่ำสุด $" + planPrice.toFixed(2);

  return {
    label: "ถ้าลง 20% รับได้ไหม",
    icon: pass ? "✅" : "⚠️",
    pass: pass,
    note: note
  };
}

function getChecklistSummary(score) {
  if (score >= 4) return "ผ่านเกณฑ์ส่วนใหญ่";
  if (score === 3) return "กลาง ๆ ต้องคุมไม้";
  return "เสี่ยงสูง รอจังหวะ/ลดขนาดไม้";
}

// =========================================================================
// 4. MESSAGE FORMATTING & SENDING (จัดรูปแบบข้อความพร้อมระบบเตือนด่วน)
// =========================================================================
function sendStockSummary(title) {
  let headerMessage = title + "\n";
  let alertMessage = "";
  let bodyMessage = "━━━━━━━━━━━━━━━━━━━━\n";
  let footerMessage = "━━━━━━━━━━━━━━━━━━━━\n🌟 หุ้นเด่นน่าจับตาชั่วโมงนี้:\n";

  let hasAlert = false;
  let interestingStocks = [];

  TICKERS.forEach(ticker => {
    const data = fetchStockData(ticker);
    if (data) {
      // 1. ตรวจสอบว่าหุ้นเข้าเงื่อนไขเตือนด่วน (ถึงราคาเป้าซื้อไม้แรก) หรือไม่
      if (data.isAlert) {
        if (!hasAlert) {
          alertMessage += "🚨 [ALERT] หุ้นเข้าเขตซื้อด่วน! 🚨\n";
          hasAlert = true;
        }
        alertMessage += `🔥 ${ticker}: ราคาปัจจุบัน $${data.price} ถึงเป้าซื้อแล้ว! (เป้า: $${data.firstEntry})\n`;
      }

      // เก็บข้อมูลหุ้นที่มีสัญญาณขยับตัวน่าสนใจ
      if (data.action.includes("BUY") || data.action.includes("WAIT") || data.action.includes("SELL") || data.checklist.score >= 4) {
        interestingStocks.push({
          ticker: ticker,
          action: data.action,
          entry: data.firstEntry,
          checklist: data.checklist
        });
      }

      // เนื้อหารายชื่อหุ้นทั้งหมดประจำชั่วโมง
      bodyMessage += `${ticker}: $${data.price} [รับ:${data.support} ต้าน:${data.resistance}]\n`;
      bodyMessage += `   👉 ตั้งรับไม้แรก: $${data.firstEntry} | สถานะ: ${data.action}\n`;
      bodyMessage += formatChecklist(data.checklist);
    }
  });

  if (hasAlert) {
    alertMessage += "━━━━━━━━━━━━━━━━━━━━\n";
  }

  // สรุปหุ้นเด่นท้ายข้อความ
  if (interestingStocks.length > 0) {
    interestingStocks.forEach(item => {
      footerMessage += `• ${item.ticker} -> ${item.action} | Checklist ${item.checklist.score}/${item.checklist.maxScore} (${item.checklist.summary})\n`;
    });
  } else {
    footerMessage += `• ไม่พบสัญญาณซื้อ/ขายรุนแรง (เน้นถือครอง)\n`;
  }

  // รวมร่างข้อความ: [หัวข้อหลัก] + [กล่องแจ้งเตือนด่วน (ถ้ามี)] + [รายชื่อหุ้น] + [สรุปท้าย]
  const finalMessage = headerMessage + alertMessage + bodyMessage + footerMessage;

  sendToLineMessagingAPI(finalMessage);
}

function formatChecklist(checklist) {
  const items = [
    checklist.business,
    checklist.finance,
    checklist.valuation,
    checklist.trend,
    checklist.risk
  ];

  let message = `   🧭 Checklist: ${checklist.score}/${checklist.maxScore} (${checklist.summary})\n`;
  items.forEach(item => {
    message += `      ${item.icon} ${item.label}: ${item.note}\n`;
  });
  return message;
}

function sendToLineMessagingAPI(message) {
  const url = "https://api.line.me/v2/bot/message/push";
  const token = LINE_CHANNEL_ACCESS_TOKEN.toString().trim();
  const targetId = LINE_TARGET_ID.toString().trim();

  const payload = {
    "to": targetId,
    "messages": splitLineMessages(message).map(text => ({ "type": "text", "text": text }))
  };

  const options = {
    "method": "post",
    "contentType": "application/json",
    "payload": JSON.stringify(payload),
    "headers": { "Authorization": "Bearer " + token },
    "muteHttpExceptions": true
  };

  try {
    UrlFetchApp.fetch(url, options);
  } catch (e) {
    Logger.log("⚠️ พังขณะยิงข้อความเข้า LINE: " + e.toString());
  }
}

// =========================================================================
// 5. INITIAL INSTALLATION TRIGGER (คำสั่งเปิดระบบทำงานอัตโนมัติ)
// =========================================================================
function setupAutomatedTrigger() {
  const triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(t => ScriptApp.deleteTrigger(t));

  ScriptApp.newTrigger("mainStockTracker")
    .timeBased()
    .everyMinutes(30)
    .create();

  Logger.log("✅ [สำเร็จ] ตั้งค่าระบบอัปเดตตามเวลาตลาดสหรัฐ 20:30-03:00 และแจ้งเตือนด่วนไม้แรกเรียบร้อยแล้ว!");
}

// =========================================================================
// 6. MOCK TEST FUNCTION (ฟังก์ชันทดสอบส่งข้อความระบบแจ้งเตือนด่วน)
// =========================================================================
/**
 * รันฟังก์ชันนี้เพื่อดูฟอร์แมตหน้าตาตอนที่หุ้นดิ่งลงถึงเป้าซื้อ
 */
function runMockTest() {
  const mockChecklist = buildInvestmentChecklist({
    currentPrice: 200,
    firstEntry: 200,
    support: 231.8,
    fundamentals: {
      revenueGrowth: 0.12,
      earningsGrowth: 0.18,
      profitMargins: 0.24,
      debtToEquity: 45,
      freeCashflow: 1200000000,
      forwardPE: 28,
      targetMeanPrice: 230
    },
    trend: {
      label: "ยังอยู่ขาขึ้นไหม",
      icon: "✅",
      pass: true,
      note: "MA50 $195.00 | MA200 $170.00"
    }
  });

  let mockMessage = "⏰ [อัปเดตรายชั่วโมง] รอบเวลา 22:00 น.\n";
  mockMessage += "🚨 [ALERT] หุ้นเข้าเขตซื้อด่วน! 🚨\n";
  mockMessage += "🔥 NVDA: ราคาปัจจุบัน $200.00 ถึงเป้าซื้อแล้ว! (เป้า: $200.00)\n";
  mockMessage += "━━━━━━━━━━━━━━━━━━━━\n";
  mockMessage += "NVDA: $200.00 [รับ:231.80 ต้าน:242.10]\n";
  mockMessage += "   👉 ตั้งรับไม้แรก: $200.00 | สถานะ: 🟢 BUY (ราคาถึงเป้าซื้อไม้แรกแล้ว)\n";
  mockMessage += formatChecklist(mockChecklist);
  mockMessage += "VOO: $510.15 [รับ:505.00 ต้าน:512.00]\n";
  mockMessage += "   👉 ตั้งรับไม้แรก: $454.50 | สถานะ: 📈 BULLISH\n";
  mockMessage += formatChecklist(mockChecklist);
  mockMessage += "━━━━━━━━━━━━━━━━━━━━\n";
  mockMessage += "🌟 หุ้นเด่นน่าจับตาชั่วโมงนี้:\n";
  mockMessage += "• NVDA -> 🟢 BUY (ราคาถึงเป้าซื้อไม้แรกแล้ว) | Checklist 5/5 (ผ่านเกณฑ์ส่วนใหญ่)";

  sendToLineMessagingAPI(mockMessage);
}

// =========================================================================
// 7. UTILITY FUNCTIONS
// =========================================================================
function getThaiLocalTime(date) {
  const tzOffset = THAI_TIMEZONE_OFFSET_HOURS * 60 * 60 * 1000;
  return new Date(date.getTime() + (date.getTimezoneOffset() * 60000) + tzOffset);
}

function isUsMarketOpenThaiTime(hour, minute) {
  const minuteOfDay = (hour * 60) + minute;
  return minuteOfDay >= US_MARKET_OPEN_MINUTE_OF_DAY || minuteOfDay <= US_MARKET_CLOSE_MINUTE_OF_DAY;
}

function isWithinTriggerWindow(hour, minute, targetMinuteOfDay) {
  const minuteOfDay = (hour * 60) + minute;
  return minuteOfDay >= targetMinuteOfDay && minuteOfDay < targetMinuteOfDay + TRIGGER_MATCH_WINDOW_MINUTES;
}

function formatThaiTime(hour, minute) {
  return padTwoDigits(hour) + ":" + padTwoDigits(minute);
}

function padTwoDigits(value) {
  return value.toString().padStart(2, "0");
}

function splitLineMessages(message) {
  const chunks = [];
  const lines = message.split("\n");
  let current = "";

  lines.forEach(line => {
    const nextLine = current ? current + "\n" + line : line;
    if (nextLine.length > LINE_TEXT_CHUNK_LIMIT && current) {
      chunks.push(current);
      current = line;
    } else {
      current = nextLine;
    }
  });

  if (current) chunks.push(current);
  return chunks.slice(0, 5);
}

function rawNumber(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  if (typeof value.raw === "number") return value.raw;
  return null;
}

function compactNumbers(values) {
  return values.filter(value => isFiniteNumber(value));
}

function movingAverage(values, days) {
  if (!values || values.length < days) return null;
  const selected = values.slice(values.length - days);
  const sum = selected.reduce((total, value) => total + value, 0);
  return sum / selected.length;
}

function isFiniteNumber(value) {
  return typeof value === "number" && isFinite(value);
}

function valueAtLeast(value, minimum) {
  return isFiniteNumber(value) && value >= minimum;
}

function formatPercentOrNA(value) {
  if (!isFiniteNumber(value)) return "N/A";
  return (value * 100).toFixed(1) + "%";
}

function formatNumberOrNA(value) {
  if (!isFiniteNumber(value)) return "N/A";
  return value.toFixed(2);
}

function formatMoneyOrNA(value) {
  if (!isFiniteNumber(value)) return "N/A";
  return "$" + value.toFixed(2);
}

function formatCompactOrNA(value) {
  if (!isFiniteNumber(value)) return "N/A";
  const abs = Math.abs(value);
  if (abs >= 1000000000) return (value / 1000000000).toFixed(2) + "B";
  if (abs >= 1000000) return (value / 1000000).toFixed(2) + "M";
  if (abs >= 1000) return (value / 1000).toFixed(2) + "K";
  return value.toFixed(2);
}
