# DashBoard_I-Reporter

Dashboard สำหรับการตรวจ CNC โดยใช้ React/Vite, Node.js/TypeScript, Prisma
และ PostgreSQL พัฒนาจาก **Codebase ชุดเดียวกัน** สำหรับ Development และ Production
(Production ต้องผ่าน Deployment/UAT ก่อนใช้งานจริง)

## โครงสร้างไฟล์

- `apps/frontend/` — React Dashboard / User Admin / System Errors และ Tests
- `apps/backend/` — Backend API, Worker, Auth, Import, DB ORM และ Tests
- `database/` — Mapping, Schema และสคริปต์ฐานข้อมูลที่มี Guard
- `.env.example` — รายการค่าที่ต้องตั้ง โดยไม่มีรหัสผ่าน
- `.env` — **ไฟล์ตั้งค่าหลักเพียงไฟล์เดียว** สำหรับ Backend/Worker และ Vite Development
- `DEPLOYMENT.md` — แนวทางติดตั้งแบบ Production/HTTPS/Reverse Proxy
- `../Project_Hub/` — Project Hub / AGENTS / QA หลักฐาน (ไม่อยู่ใน Git)
- `../system_Launcher/` — Windows BAT สำหรับรันเฉพาะเครื่อง (ไม่อยู่ใน Git)
- `../data/` — ข้อมูลต้นฉบับและ SQL Backup ที่อนุญาต (ไม่อยู่ใน Git)

ไม่สร้างโฟลเดอร์เปล่าหรือวาง Test ปะปนกับ Runtime Source

## การติดตั้งและรันเครื่องพัฒนา

จาก Code/:

```powershell
npm ci
npm run dev:backend
npm run dev:frontend
```

ตั้งค่า `Code/.env` จาก `Code/.env.example` ก่อนเริ่ม (ไฟล์จริงเก็บเป็น Private
และถูก Git Ignore) PostgreSQL ที่ได้รับอนุมัติต้องพร้อมเชื่อมต่อแล้ว
Backend ใช้ `PORT` และ `API_BIND_HOST` จากไฟล์กลาง
Frontend ใช้ `WEB_PORT`, `WEB_BIND_HOST` และ Proxy ไปที่ Backend บนเครื่องเดียวกัน
**ไม่ต้องใส่ IP Wi-Fi แบบ Hardcode**; ส่งลิงก์ LAN ปัจจุบันตามที่ Launcher แสดง

ระบบยังคง Login/RBAC, Origin/CSRF และการตรวจสิทธิ์ฐานข้อมูล
ไฟล์ `.env` ไม่ถูกส่งไปยัง Browser และห้าม Commit รหัสผ่าน

## ตรวจสอบก่อนส่งงาน

```powershell
npm run typecheck
npm run lint
npm test
npm run build
```

การตรวจสอบ Schema/Seed ของฐาน Mock ใช้สคริปต์ Guard เฉพาะฐานแยกเท่านั้น
ไม่ใช้แทนการย้ายฐาน Production และไม่เปลี่ยน SQL Backup ต้นฉบับ

## การขึ้น Production

อ่าน [DEPLOYMENT.md](DEPLOYMENT.md): Build Frontend ให้เป็น Static Site,
รัน Backend/Worker เป็น Service และใช้ HTTPS Reverse Proxy จากเครือข่ายภายใน
เปลี่ยนเฉพาะ `.env` และ Infrastructure ตามเครื่องใหม่ ไม่แก้ Business Logic
การติดตั้ง Production จริงยังต้องได้รับอนุมัติและตรวจสอบกับระบบโรงงาน
