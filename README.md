# CNC Inspection Trend Dashboard

เว็บสำหรับดูแนวโน้มผลตรวจชิ้นงาน CNC จาก Check Sheet ผู้ใช้เลือกช่วงเวลา รุ่น และจุดตรวจเพื่อเทียบค่าที่วัดได้กับเกณฑ์ MIN/MAX แล้วเปิดตารางดูรายละเอียดของชิ้นงานที่ต้องตรวจซ้ำ

**React · TypeScript · Recharts · Node.js · Express · PostgreSQL · Prisma**

![กราฟข้อมูลจำลอง 12 ชิ้น ผ่าน 11 ชิ้น โดยชิ้นที่ 8 วัดได้ 10.06 มม. เกินเกณฑ์บน 0.01 มม.](./inspection-demo.svg)

> **ภาพจำลองสำหรับพอร์ตโฟลิโอ** ตัวเลขและชื่อชิ้นงานทั้งหมดสมมติขึ้น ภาพนี้วาดขึ้นเพื่ออธิบายวิธีอ่านผล โดยไม่ได้เชื่อมต่อระบบโรงงาน

## ลองอ่านผลตรวจ

สมมติว่ารูเจาะที่จุด 01 ต้องมีเส้นผ่านศูนย์กลาง **9.95–10.05 มม.** พื้นสีเขียวแสดงช่วงที่ยอมรับได้ จุดสีแดงที่ชิ้นที่ 08 อยู่เหนือช่วงดังกล่าว เมื่อดูค่ารายชิ้นจะเห็นว่าเกินเกณฑ์บน 0.01 มม.

| ชิ้นตัวอย่าง | ค่าที่วัดได้ (มม.) | ผลตรวจ |
| --- | ---: | --- |
| 07 | 10.02 | OK |
| 08 | 10.06 | NG |
| 09 | 10.04 | OK |

## งานที่รับผิดชอบ

- ออกแบบ พัฒนา และทดสอบกราฟกับตารางเพื่อดูแนวโน้มและตรวจสอบผล OK/NG
- พัฒนาการเข้าสู่ระบบและแยกสิทธิ์ผู้ดูข้อมูลกับผู้ดูแลระบบ
- พัฒนาการซิงก์ข้อมูลผลตรวจเพื่อให้เว็บไซต์อ่านจากฐานข้อมูลของตัวเอง

## ตัวอย่างโค้ดและการทดสอบ

| อยากดูเรื่องอะไร | เปิดไฟล์ |
| --- | --- |
| กราฟแสดงค่าที่วัดได้ | [MeasurementChart.tsx](./apps/frontend/src/features/dashboard/charts/MeasurementChart.tsx) |
| การแสดงผลทศนิยมและค่าที่อยู่นอกเกณฑ์ | [DashboardCharts.test.tsx](./apps/frontend/tests/dashboard/DashboardCharts.test.tsx) |
| การตรวจสิทธิ์ตามบทบาท | [authorization.test.ts](./apps/backend/tests/integration/authorization.test.ts) |

## การทดลองและการติดตั้ง

ดูภาพและตารางด้านบนได้ทันทีโดยไม่ต้องติดตั้ง การรันระบบเต็มรูปแบบต้องตั้งค่าสภาพแวดล้อมและเตรียมฐานข้อมูลแยกต่างหาก ใช้ข้อมูลจำลองและฐานทดสอบที่ได้รับอนุญาตเท่านั้น เก็บค่าลับไว้นอก Git

รายละเอียดสำหรับผู้พัฒนาอยู่ใน [คู่มือติดตั้ง](./DEPLOYMENT.md) และ [คู่มือ Backend](./apps/backend/README.md)

---


## ความสามารถหลัก

- **วิเคราะห์ผลการตรวจ** รองรับ CENTER, ARM และ BOOM เลือกช่วงวันที่ รุ่น และจุดตรวจเพื่อดูกราฟค่าตรวจเทียบ MIN/MAX หรือสรุปผล OK/NG พร้อมตารางรายละเอียด ผลรายวันแสดงรถล่าสุดสูงสุด 30 คันต่อสถานี รุ่น และวัน
- **ติดตาม Defect ล่าสุด** แสดงผลตรวจล่าสุดและรายละเอียดตามจุดตรวจ
- **วิเคราะห์แนวโน้ม** แสดงการกระจายของค่าตรวจและแนวโน้มเทียบกับมาตรฐาน
- **จัดการผู้ใช้** Admin เพิ่ม แก้ไข และจัดการสถานะบัญชี ระบบแยกสิทธิ์ระหว่าง Admin กับ Viewer
- **เพิ่มผู้ใช้จาก Excel** Admin ดาวน์โหลดแม่แบบ ตรวจสอบข้อมูล ดูตัวอย่าง ยืนยันการนำเข้า และดูประวัติได้ แม่แบบภาษาไทยใช้คอลัมน์ `employee_id`, `first_name`, `last_name` ตามลำดับและต้องกรอกครบ ระบบรวมชื่อกับนามสกุลก่อนบันทึกและจำกัดที่ 150 ตัวอักษร ไฟล์เดิมที่ใช้ `employee_id`, `full_name` ยังรองรับ ทั้งสองรูปแบบรับสูงสุด 5,000 รายการต่อไฟล์
- **จัดการการซิงค์ข้อมูล** Admin สั่งซิงค์ทันที เปิดหรือปิดการซิงค์อัตโนมัติ และดูสถานะการเชื่อมต่อกับประวัติรอบซิงค์ได้
- **System Log** Admin ค้นหาและดูรายละเอียดเหตุการณ์ของระบบ รวมถึงรอบการซิงค์และการเปิดหรือปิดซิงค์อัตโนมัติ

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
Browser → Internal ingress → Express Backend → Website PostgreSQL
                                 ├── เสิร์ฟ React จาก apps/frontend/dist/
                                 ├── User Import Worker → Website PostgreSQL
                                 └── Sync Worker
                                     ├── อ่านจาก Factory PostgreSQL
                                     └── บันทึกลง Website PostgreSQL
```

Launcher ที่อยู่ใน Git คือ `config/launcher.mjs` ส่วน `apps/backend/src/server-runtime.ts` ประกอบ API และควบคุม Worker ทั้งสองตัว การตั้งค่าฐานข้อมูล การติดตั้ง และหลักฐานสำหรับ Sync อยู่ในคู่มือปฏิบัติงาน [DEPLOYMENT.md](./DEPLOYMENT.md)

## Project Structure

```text
Code/
├── apps/
│   ├── frontend/
│   │   ├── src/
│   │   │   ├── main.tsx            # จุดเข้า React
│   │   │   ├── app/                # โครงหน้าและเมนู
│   │   │   ├── features/
│   │   │   │   ├── dashboard/      # วิเคราะห์ผลการตรวจและตัวกรอง
│   │   │   │   │   └── charts/     # MeasurementChart, ChoiceChart, ตารางและไฟล์ประกอบกราฟ
│   │   │   │   ├── live/           # ติดตาม Defect ล่าสุด
│   │   │   │   ├── process-capability/ # วิเคราะห์แนวโน้ม
│   │   │   │   ├── sync-management/    # จัดการการซิงค์ข้อมูล
│   │   │   │   ├── system-log/         # System Log
│   │   │   │   ├── auth/               # เข้าสู่ระบบ
│   │   │   │   ├── users/              # จัดการผู้ใช้
│   │   │   │   └── user-import/        # เพิ่มผู้ใช้จาก Excel และประวัติ
│   │   │   ├── components/         # ส่วนติดต่อที่หลายฟีเจอร์ใช้ร่วมกัน
│   │   │   ├── lib/                # เครื่องมือและบริการที่ใช้ร่วมกัน
│   │   │   └── styles/             # Global styles
│   │   ├── tests/                  # Vitest แยกตามฟีเจอร์
│   │   └── vite.config.ts          # ตั้งค่า Build และเทสต์
│   └── backend/
│       ├── src/
│       │   ├── server.ts           # จุดเข้า Backend และคำสั่งตรวจการตั้งค่า
│       │   ├── server-runtime.ts   # ประกอบ API และ Worker
│       │   ├── worker.ts           # จุดเข้า User Import Worker
│       │   ├── sync-worker.ts      # จุดเข้า Sync Worker
│       │   ├── commands/           # คำสั่ง CLI สำหรับตรวจฐานและซิงค์
│       │   ├── config/             # ค่าระบบ การเชื่อมฐาน และขั้นตอน Direct Sync
│       │   └── modules/            # API และตรรกะของแต่ละฟีเจอร์
│       ├── prisma/                 # Prisma schema
│       └── tests/                  # เทสต์ Backend และเทสต์ฐาน QA
├── config/                         # Launcher, ingress และการจัดการค่าตั้งต้น
├── database/                       # SQL migrations, สคริปต์และคู่มือฐานข้อมูล
├── package.json                    # คำสั่งและ npm workspaces
└── DEPLOYMENT.md                   # คู่มือติดตั้งและเปิดระบบ
```

ในโฟลเดอร์งานบน Windows มี `system_Launcher/` สำหรับสคริปต์เปิดและรีสตาร์ต Website, `Project_Hub/` สำหรับเอกสารประสานงานและผลตรวจ และ `data/` สำหรับไฟล์อ้างอิงของงาน ทั้งสามโฟลเดอร์อยู่ข้าง `Code/` และอยู่นอก Git repository

## การติดตั้งและเปิด Website

ใช้ Node.js 24 และ npm 11 รันคำสั่งจากราก `Code/` สำหรับเครื่องใหม่ให้ติดตั้งด้วย `npm ci` แล้วเตรียมฐาน Website, การลงทะเบียนค่าตั้งต้น, หลักฐาน Sync และ ingress ตามคู่มือติดตั้ง [Fresh start from GitHub](./DEPLOYMENT.md#fresh-start-from-github)

ตรวจการตั้งค่าก่อนเปิดระบบด้วยคำสั่งนี้

```powershell
npm run check:website --workspace=apps/backend
```

เมื่อเตรียมระบบและ build เรียบร้อย ให้ใช้ `npm run start:website` เพื่อเปิด Website และ Worker ทั้งสองตัว กด Ctrl+C ในคอนโซลเดิมเพื่อหยุดบริการที่ Launcher เปิดไว้

## การตรวจโค้ดและ Build

รันจากราก `Code/` ใน checkout สำหรับทดสอบ โดย build ก่อนรันเทสต์ เพราะเทสต์ Backend มีกรณีที่เรียกใช้ไฟล์จาก `apps/backend/dist/`

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

หากต้องรัน `npm run test:db --workspace=apps/backend` ให้ใช้ฐาน QA ที่แยกและจัดเตรียมไว้สำหรับการทดสอบโดยเฉพาะ [คู่มือ Backend](./apps/backend/README.md)
