# DashBoard_I-Reporter

`Code/` เป็นรากพื้นที่โค้ดและ Git repository เตรียมโฟลเดอร์สำหรับพัฒนาตาม Project Hub §15; ก่อนเริ่มงานให้อ่านบริบทบนเครื่อง Local ที่ `../Project_Hub/AGENTS.md` และค้น Hub ฉบับล่าสุดด้วย Pattern `../Project_Hub/*Project_Hub_v*.md` โดยเทียบเลขชื่อไฟล์/Header รายละเอียดข้อกำหนดและหลักฐานตรวจรับอยู่ใน Hub

`../Project_Hub/` (รวม Hub/AGENTS) และ `../data/` เป็น **Local-only ไม่รวมใน Git** ตามคำสั่งผู้ใช้ ทั้งสองอยู่ข้าง `Code/` และอยู่นอกราก Git; เครื่องใหม่ต้องรับบริบทและข้อมูลผ่านช่องทางแยก ไฟล์ Local เดิมคงอยู่

| โฟลเดอร์ | พื้นที่ |
|---|---|
| [`apps/frontend/src/`](apps/frontend/README.md) | Frontend แยกตาม Feature: `app/`, `features/auth/`, `features/dashboard/`, `features/users/`, `features/user-import/`, `features/system-errors/`, `lib/` และ `styles/` (ดู [โครงสร้างจริง](apps/frontend/README.md)) |
| `apps/backend/src/`, `apps/backend/prisma/`, `apps/backend/tests/` | Backend, ORM mapping และการทดสอบโมดูล |
| `apps/frontend/tests/`, `apps/backend/tests/` | ชุดตรวจสอบแยกจาก Runtime Source ไม่ปะปนกับ Components/Services |
| `database/app-migrations/`, `database/checks/` | Reviewed website migrations และ schema checks |
| `database/scripts/`, `../Project_Hub/reviews/scripts/` | เครื่องมือจัดการฐาน Mock ที่มี Guard และหลักฐาน QA แบบ Local-only |
| `../Project_Hub/`, `../data/` | Local-only นอก Code: Hub/กฎ และไฟล์อ้างอิงเดิม ไม่รวม Git |

สถานะ: มี npm workspaces, TypeScript strict และ ESLint ส่วนกลาง โดยจัด Frontend ตาม Feature และแยก Tests ออกจาก Runtime Source แล้ว; โฟลเดอร์ว่างที่เก็บไว้เผื่ออนาคต เช่น `packages/contracts/` และ `tests/e2e/` ถูกลบออก และจะสร้างใหม่เมื่อมีงานจริงเท่านั้น

ใช้ Node.js 24 LTS และ npm 11 จากโฟลเดอร์ `Code/` ติดตั้ง dependencies ตาม lockfile:

```sh
npm ci
```

เปิด Backend และ Frontend ในเทอร์มินัลแยกกัน โดยรันจาก `Code/`:

```sh
npm run dev:backend
```

```sh
npm run dev:frontend
```

Backend รับเฉพาะ local loopback บนพอร์ต 3000 โดยค่าเริ่มต้น; Frontend ใช้พอร์ต 5173 และเปิดจาก IP ปัจจุบันของเครื่องในวง LAN เดียวกันได้ (Vite local-subnet gate) ไม่ต้องฝัง IP เครื่องไว้ใน Source. หากพอร์ตถูกใช้งานอยู่ Vite จะไม่ย้ายพอร์ตอัตโนมัติ (`strictPort`); แก้ Port ด้วย Environment Configuration แล้ว Restart ตามคู่มือที่เกี่ยวข้อง.

ตรวจ Backend liveness โดยเรียก `GET http://localhost:3000/health/live`; เมื่อกระบวนการทำงานจะตอบ HTTP 200 และ JSON `{"status":"ok"}`. ผลนี้ตรวจเฉพาะว่ากระบวนการตอบสนอง ไม่ยืนยันการเชื่อมต่อฐานข้อมูล

Vite ส่งคำขอที่ขึ้นต้นด้วย `/api` ไป Backend โดยคง prefix เดิม; **`/api/health/live` ไม่ใช่ endpoint ปัจจุบัน** และตอบ 404. Endpoint ตรวจ liveness ปัจจุบันคือ `/health/live` บน Backend โดยตรง

| คำสั่ง | การใช้งาน |
|---|---|
| `npm run dev:frontend` / `npm run dev:backend` | เริ่ม Frontend / Backend สำหรับพัฒนา |
| `npm run lint` | ตรวจ JavaScript/TypeScript ด้วย ESLint ส่วนกลาง |
| `npm run typecheck` | รัน `typecheck` ของทุก workspace |
| `npm test` | รัน `test` ของทุก workspace |
| `npm run build` | รัน `build` ของทุก workspace |

Backend และ Frontend มี workspace manifests และสคริปต์สำหรับคำสั่งเหล่านี้แล้ว; การไม่มี workspace หรือสคริปต์ที่จำเป็นเป็นข้อผิดพลาด ไม่ถือว่า Test/Build ผ่าน
