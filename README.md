# XAUUSD ICT Quant Desk — ระบบสรุป Bias ทองคำอัตโนมัติ + ยิงเข้า Discord (ฟรี 100%)

ระบบเว็บ Dashboard + บอทแจ้งเตือน **Discord Webhook** ที่ออกแบบมาเฉพาะสำหรับเทรดเดอร์ **XAUUSD สาย ICT (Inner Circle Trader)** ผสานกับ **โมเดลเชิงปริมาณ (5-Pillar Statistical Model)** โดยไม่เสียค่าเช่าเซิร์ฟเวอร์และไม่บังคับใช้ API เสียเงินแม้แต่ตัวเดียว

---

## โมเดลคำนวณ Bias 5 เสาหลัก (±100 คะแนน) + Event Gate

| เสาหลัก | น้ำหนัก | ตัวแปรที่ใช้จริง (ฟรี 100%) |
| :--- | :---: | :--- |
| **1. Macro & Opportunity Cost** | **30%** | 10Y Real Yield (FRED `DFII10` — Beta สูงสุดของทอง), US10Y (`^TNX`), DXY (`DX-Y.NYB`), Breakeven Inflation (`T10YIE`), US2Y & Yield Curve (`DGS2`, `T10Y2Y`) |
| **2. ICT Time, Price & Liquidity** | **30%** | Daily Order Flow (EMA20/50), **NY Midnight Open (AMD)**, **IPDA 20/40/60-Day Premium/Discount**, **Judas Swing / Session Sweep**, Active Unmitigated **1D & 4H FVGs (BISI/SIBI)** |
| **3. Intermarket & ICT SMT** | **15%** | **SMT Divergence อัตโนมัติ (XAU vs XAG Silver และ XAU vs DXY Inverse SMT)**, Gold/Silver Ratio, GDX/GLD, USDJPY, USDCNY |
| **4. Positioning & Flows** | **15%** | **CFTC COT Report** (Commercials 26W & Managed Money 52W COT Index + เตือนภาวะ Crowded Long Squeeze), GLD ETF Flow, COMEX–Spot EFP Spread |
| **5. Risk Regime & Seasonality** | **10%** | **Non-Linear VIX** (แยกโหมด Safe-Haven กับ **Dash for Cash** เมื่อ VIX > 35), WTI Oil, Copper/Gold, สถิติฤดูกาลทอง 20 ปี |
| **Overlay: Seek & Destroy Gate** | Filter | ดึง **ForexFactory Red Folder** แจ้งเตือนก่อนข่าวใหญ่ (CPI, NFP, FOMC, PCE, Powell) และวันจันทร์ไร้ข่าวแดง |

---

## รอบเวลาอัปเดตอัตโนมัติ (ปรับเวลา Summer/Winter DST อัตโนมัติตามนิวยอร์ก)

| รอบ (Checkpoint) | เวลานิวยอร์ก (NY) | เวลาไทย (หน้าหนาว EST / หน้าร้อน EDT) | หน้าที่หลักตาม ICT |
| :--- | :---: | :---: | :--- |
| `ASIAN_OPEN` | 19:00 NY | 07:00 / 06:00 น. | สรุปปิด NY เมื่อคืน + แผนรายวัน + ปฏิทินข่าวแดงทั้งวัน |
| `LONDON_OPEN` | 02:00 NY | 14:00 / 13:00 น. | สรุปกรอบ Asian High/Low + เตรียมจับ Judas Swing ช่วง London Open |
| `NY_PRE_OPEN` | 07:00 NY | 19:00 / 18:00 น. | สรุป London (กวาด Asian แล้วหรือยัง?) + เตรียมรับข่าว 8:30 NY |
| `NY_POST_NEWS` | 09:15 NY | 21:15 / 20:15 น. | สรุปผลหลังข่าวแดง 8:30 NY + เช็ก SMT ก่อนเข้า Silver Bullet (10:00–11:00 NY) |
| `LONDON_CLOSE` | 11:30 NY | 23:30 / 22:30 น. | สรุปช่วง London Close Killzone (PM Fix / จุดพักตัวหรือกลับตัว) |
| `NY_CLOSE` | 17:05 NY | 05:05 / 04:05 น. | ปิดแท่ง Daily + **ตรวจคำตอบความแม่นยำ Bias (Win Rate)** บันทึกลง History |

---

## วิธีรันทดสอบบนเครื่องตัวเอง (2 คำสั่ง)

```bash
# 1. ดึงข้อมูลสดทุกแหล่งและสร้าง Snapshot (เพิ่ม --notify เพื่อยิงเข้า Discord จริง)
npm run update

# 2. เปิดเว็บ Dashboard ดูในเครื่องที่ http://127.0.0.1:4173
npm run serve
```

> ทดสอบดูหน้าตาข้อความ Discord ก่อนส่งจริง (Dry Run): `npm run test:discord`

---

## วิธีเปิดใช้งานฟรี 100% บน GitHub Pages + Discord Webhook (ทำครั้งเดียวจบ!)

### ขั้นที่ 1: สร้าง Discord Webhook ฟรี
1. เปิด Discord Server ของคุณ → เข้าไปที่ห้องที่ต้องการให้บอทส่งสรุป (เช่น `#xauusd-bias`)
2. กดรูปเฟือง **Edit Channel** → **Integrations** → **Webhooks** → **New Webhook**
3. ตั้งชื่อเช่น `XAUUSD ICT Desk` แล้วกด **Copy Webhook URL** เก็บไว้

### ขั้นที่ 2: อัปโหลดโค้ดขึ้น GitHub
1. สร้าง Repository ใหม่บน GitHub (Public ฟรีไม่จำกัดนาที Actions / หรือ Private ก็ได้ฟรี 2,000 นาที/เดือน เหลือเฟือ!)
2. อัปโหลดไฟล์ทั้งหมดในโฟลเดอร์นี้ขึ้น branch `main`

### ขั้นที่ 3: เปิดเว็บฟรีด้วย GitHub Pages
1. เข้าไปที่ **Settings** → **Pages** ใน GitHub Repo ของคุณ
2. ตรง **Build and deployment → Source** เลือก `Deploy from a branch`
3. เลือก Branch: `main` และ Folder: `/docs` → กด **Save**
4. รอ 1 นาที คุณจะได้ลิงก์เว็บฟรี เช่น `https://<username>.github.io/<repo-name>/`

### ขั้นที่ 4: ใส่ Secrets สำหรับ Discord (และ AI ฟรีถ้าต้องการ)
เข้าไปที่ **Settings** → **Secrets and variables** → **Actions** → **New repository secret**:
- `DISCORD_WEBHOOK_URL` = วาง URL Webhook จากขั้นที่ 1
- `DASHBOARD_URL` = วางลิงก์ GitHub Pages จากขั้นที่ 3 (เพื่อให้ใน Discord มีปุ่มกดเข้าเว็บ)
- *(ตัวเลือกเสริม — ฟรี)* `GEMINI_API_KEY` = คีย์ฟรีจาก [Google AI Studio](https://aistudio.google.com/) หากอยากให้ Gemini 2.5 Flash ช่วยเรียบเรียงบทวิเคราะห์ภาษาไทยเสริมจากสูตร Quant (ถ้าไม่ใส่ ระบบก็มี Rule-Based Playbook ภาษาไทยให้อยู่แล้วครับ)

### ขั้นที่ 5: กดทดสอบรันครั้งแรก
ไปที่แท็บ **Actions** → เลือก **Update XAUUSD ICT Bias & Discord Alert** → กด **Run workflow** → ภายใน ~10 วินาที เว็บจะอัปเดตและข้อความจะเด้งเข้า Discord ทันที!

---

### เคล็ดลับอัปเกรดความแม่นเวลา 100% (ฟรี — แก้ปัญหา GitHub Cron ดีเลย์ 5–20 นาที)
ระบบ GitHub Actions Cron ในตัวจะรันอัตโนมัติให้อยู่แล้ว แต่ถ้าอยากให้ยิง **ตรงเวลาเป๊ะระดับวินาที** ทุก Session:
1. สมัคร [cron-job.org](https://cron-job.org) (ฟรี)
2. สร้าง GitHub Personal Access Token (Fine-grained) ที่มีสิทธิ์แค่ `Actions: Read and write` บน repo นี้
3. ตั้ง Cron Job บน `cron-job.org` โดยเลือก Timezone เป็น **`America/New_York`** (มันปรับ DST ให้อัตโนมัติ!) แล้วยิง `POST` ไปที่:
   `https://api.github.com/repos/<USERNAME>/<REPO>/actions/workflows/update-bias.yml/dispatches`
   - Header: `Authorization: Bearer <YOUR_GITHUB_PAT>`, `Accept: application/vnd.github+json`
   - Body: `{"ref":"main","inputs":{"force":"true"}}`
