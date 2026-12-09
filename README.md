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

Frontend อ่านผลตรวจ CNC ผ่าน API ของ Website โดย Direct Sync อ่านข้อมูลจาก Factory แบบ read-only และบันทึกผลที่ยืนยันแล้วลง Website PostgreSQL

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

## Run the approved Website

Start with the [fresh start guide](./DEPLOYMENT.md#fresh-start-from-github) for install, private Website enrollment and Sync evidence. Use the configuration check to validate the checkout:

```powershell
npm run check:website --workspace=apps/backend
```

After the approved database, private configuration and evidence, build, and ingress are ready, `npm run start:website` runs the tracked Website launcher. It serves the built frontend and starts the Import and Sync Workers. Use Ctrl+C in that console to stop the owned runtime.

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
