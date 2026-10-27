# DashBoard_I-Reporter

`Code/` เป็นรากพื้นที่โค้ดและ Git repository เตรียมโฟลเดอร์สำหรับพัฒนาตาม Project Hub §15; ก่อนเริ่มงานให้อ่านบริบทบนเครื่อง Local ที่ `../Project_Hub/AGENTS.md` และค้น Hub ฉบับล่าสุดด้วย Pattern `../Project_Hub/*Project_Hub_v*.md` โดยเทียบเลขชื่อไฟล์/Header รายละเอียดข้อกำหนดและหลักฐานตรวจรับอยู่ใน Hub

`../Project_Hub/` (รวม Hub/AGENTS) และ `../data/` เป็น **Local-only ไม่รวมใน Git** ตามคำสั่งผู้ใช้ ทั้งสองอยู่ข้าง `Code/` และอยู่นอกราก Git; เครื่องใหม่ต้องรับบริบทและข้อมูลผ่านช่องทางแยก ไฟล์ Local เดิมคงอยู่

| โฟลเดอร์ | พื้นที่ |
|---|---|
| `apps/frontend/src/` | Frontend และ UI |
| `apps/backend/src/`, `apps/backend/prisma/`, `apps/backend/tests/` | Backend, ORM mapping และการทดสอบโมดูล |
| `packages/contracts/src/` | Shared contracts |
| `database/app-migrations/`, `database/checks/` | Reviewed website migrations และ schema checks |
| `scripts/`, `tests/e2e/`, `.github/workflows/` | เครื่องมือ, E2E และ CI |
| `../Project_Hub/`, `../data/` | Local-only นอก Code: Hub/กฎ และไฟล์อ้างอิงเดิม ไม่รวม Git |

สถานะ: เตรียม npm workspaces, TypeScript strict และ ESLint ส่วนกลางแล้ว; Backend/Frontend และ Contracts เป็นพื้นที่ของเจ้าของแต่ละโมดูล

ใช้ Node.js 24 LTS และ npm 11; จากโฟลเดอร์ `Code/` ใช้ `npm ci` เพื่อติดตั้งตาม lockfile

| คำสั่ง | การใช้งาน |
|---|---|
| `npm run dev:frontend` / `npm run dev:backend` | เริ่มแอปเมื่อเจ้าของโมดูลสร้าง workspace และสคริปต์ `dev` แล้ว |
| `npm run lint` | ตรวจ JavaScript/TypeScript ด้วย ESLint ส่วนกลาง |
| `npm run typecheck` | รัน `typecheck` ของทุก workspace |
| `npm test` | รัน `test` ของทุก workspace |
| `npm run build` | รัน `build` ของทุก workspace |

คำสั่งที่ใช้ workspaces ต้องรอ package manifest และสคริปต์ของแต่ละโมดูล; การไม่มี workspace หรือสคริปต์ที่จำเป็นเป็นข้อผิดพลาด ไม่ถือว่า Test/Build ผ่าน
