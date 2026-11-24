# CNC Inspection Trend Dashboard

เว็บแดชบอร์ดสำหรับติดตามและวิเคราะห์แนวโน้มผลการตรวจสอบชิ้นงาน CNC โดยแสดงข้อมูลจาก Check Sheet ในรูปแบบกราฟและตาราง เพื่อช่วยให้ค้นหา เปรียบเทียบ และติดตามผลตรวจได้สะดวกขึ้น

> **Project status:** อยู่ระหว่างการพัฒนาและทดสอบด้วยข้อมูลจำลอง (Mock Snapshot) ยังไม่ใช่ระบบ Production และยังไม่มีการเชื่อมข้อมูลสดจาก i-Reporter

## ความสามารถหลัก

- **Inspection Dashboard:** เลือก Section → วันที่บันทึกข้อมูล → Model → จุดตรวจ เพื่อดูผลตามเงื่อนไข
- **CENTER / ARM:** รองรับจุดตรวจ CENTER 14 จุด และ ARM 35 จุด ส่วน BOOM ยังเป็นตัวเลือกที่ไม่พร้อมใช้งาน
- **Measurement Trend:** กราฟแนวโน้มค่าตรวจจริงเทียบกับช่วง MIN/MAX พร้อมตารางผลตรวจและการแสดงค่าที่อยู่นอกเกณฑ์
- **Choice Summary:** กราฟ Donut สรุปผล OK / NG
- **Authentication & Roles:** เข้าสู่ระบบและแยกสิทธิ์ระหว่าง Admin กับ Viewer
- **User Management:** Admin เพิ่ม แก้ไข และจัดการสถานะบัญชีผู้ใช้
- **Bulk User Import:** นำเข้ารายชื่อผู้ใช้จากไฟล์ Excel ผ่านขั้นตอนดาวน์โหลด Template, ตรวจสอบข้อมูล, Preview, ยืนยัน และดูประวัติ
  Template ใหม่ใช้คอลัมน์ `employee_id`, `first_name`, `last_name` ตามลำดับ โดยต้องกรอกครบและระบบรวมชื่อกับนามสกุลก่อนบันทึก (รวมกันไม่เกิน 150 ตัวอักษร) ไฟล์เดิม `employee_id`, `full_name` ยังใช้งานได้ รองรับไม่เกิน 5,000 รายการต่อไฟล์
- **System Error Logs:** Admin ค้นหาและดูบันทึกข้อผิดพลาดของระบบในรูปแบบอ่านอย่างเดียว

ข้อมูลกราฟใช้รายการตรวจที่มีข้อมูลครบตามเงื่อนไข และแสดงรถล่าสุดสูงสุด **30 คันต่อ Section / Model / วัน** โดยไม่แก้ไขข้อมูลผลตรวจจากหน้าเว็บ

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React, TypeScript, Vite, Tailwind CSS, Recharts |
| Backend API | Node.js, TypeScript, Express, Zod |
| Database | PostgreSQL, Prisma |
| Excel processing | ExcelJS และ Background Worker |
| Testing & tooling | Vitest, Node.js Test Runner, ESLint, TypeScript |

## ภาพรวมสถาปัตยกรรม

```text
Browser
  |
  v
React Frontend (Dashboard / Admin UI)
  |
  v
Express REST API (Auth / Dashboard / Users / Imports / Error Logs)
  |
  +----> PostgreSQL (Inspection Snapshot + Application Data)
  |
  +----> Background Worker (Bulk User Import)
```

Frontend ติดต่อข้อมูลผ่าน API ไม่เชื่อมต่อ PostgreSQL โดยตรง ส่วนการอ่านผลตรวจ CNC ใช้ข้อมูล Snapshot และไม่มีระบบ Live Sync ในเวอร์ชันนี้

## Project Structure

```text
.
├── apps/
│   ├── frontend/
│   │   ├── config/                 # Vite / Development network configuration
│   │   ├── src/
│   │   │   ├── app/                # Application shell และ navigation
│   │   │   ├── features/
│   │   │   │   ├── auth/           # Login
│   │   │   │   ├── dashboard/      # Filters, charts, inspection tables
│   │   │   │   ├── users/          # User management
│   │   │   │   ├── user-import/    # Excel import และ history
│   │   │   │   └── system-errors/  # System error report
│   │   │   ├── lib/                # Shared frontend services
│   │   │   └── styles/             # Global styles
│   │   ├── tests/                  # Frontend tests
│   │   └── vite.config.ts
│   └── backend/
│       ├── prisma/                 # Prisma schema
│       ├── scripts/                # Backend setup utilities
│       ├── src/
│       │   ├── config/             # Runtime configuration
│       │   ├── modules/            # Auth, dashboard, users, imports, errors
│       │   ├── server.ts           # API entry point
│       │   └── worker.ts           # Background worker entry point
│       └── tests/                  # Backend and database integration tests
├── database/
│   ├── app-migrations/             # Reviewed application SQL migrations
│   ├── checks/                     # Database validation and tests
│   └── scripts/                    # Database maintenance utilities
├── package.json                    # npm workspaces และ project scripts
├── package-lock.json               # Dependency lockfile
└── README.md
```

## Run Locally

**Prerequisites:** Node.js 24, npm 11 และ PostgreSQL ที่จัดเตรียมฐานข้อมูลและสิทธิ์สำหรับสภาพแวดล้อมทดสอบไว้แล้ว

การตั้งค่ากลางใช้ `Code/.env` จำนวน 12 ตัวแปร ตั้งค่าฐานข้อมูล Website และคง `FACTORY_SYNC_ENABLED=false` ติดตั้งใหม่ด้วย `npm run config:local -- init` แล้วทำขั้นตอนอนุมัติฐานข้อมูล หรือใช้ `npm run config:local -- migrate` สำหรับเครื่องที่มีการตั้งค่าเดิม ดูวิธีติดตั้งและย้อนกลับใน [DEPLOYMENT.md](./DEPLOYMENT.md)

1. ติดตั้ง Dependencies จากราก Repository:

   ```bash
   npm ci
   ```

2. เตรียม `.env` และไฟล์สถานะส่วนตัวตาม [ขั้นตอนติดตั้งหรือย้ายการตั้งค่า](DEPLOYMENT.md#initialize-or-migrate-local-configuration)

3. เปิด API และ Frontend ใน Terminal คนละหน้าต่าง:

   ```bash
   npm run dev:backend
   ```

   ```bash
   npm run dev:frontend
   ```

4. เปิดเว็บที่ **http://localhost:5173/** โดย Backend ใช้พอร์ต **3000** เป็นค่าเริ่มต้น

Backend เริ่ม User Import Worker ให้อัตโนมัติ ตรวจข้อความ `User import worker ready.` ก่อนทดสอบ Bulk User Import

> การเปิด Frontend อย่างเดียวไม่เพียงพอสำหรับ Login และ Dashboard ที่ต้องใช้ API/Database; การตั้งค่าฐานข้อมูลหรือบัญชีทดสอบต้องดำเนินการเฉพาะสภาพแวดล้อมที่ได้รับอนุญาต

## Deployment

ใช้ Source Code ชุดเดียวสำหรับ Development และ Production โดยเปลี่ยน Configuration/Infrastructure ไม่ Hardcode IP หรือชื่อฐานข้อมูล ทดลองอ่านแนวทาง HTTPS Reverse Proxy, Backend/Worker Service, สิทธิ์ฐานข้อมูล และข้อกำหนด UAT ใน [DEPLOYMENT.md](DEPLOYMENT.md) ก่อนติดตั้งจริง

## Quality Checks

รันจากราก Repository:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

คำสั่งเหล่านี้ใช้ตรวจ Source Code และ Build; การทดสอบที่ต้องต่อฐานข้อมูลต้องใช้ฐาน QA ที่แยกและเตรียมไว้สำหรับการทดสอบโดยเฉพาะ

---

**CNC Inspection Trend Dashboard** — Dashboard สำหรับการวิเคราะห์แนวโน้มคุณภาพงาน CNC
