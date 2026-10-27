# ฐานข้อมูล Mock — Phase 1.0-02

ชื่อฐานโครงการที่ยืนยันคือ **`CNC-_Inspection-_Trend_Dashboard`** บนคลัสเตอร์แยก.
ฐานนี้ยังใช้ข้อมูลจำลองตามขอบเขตรอบนี้: 8 ตาราง / 6 FK ตามแบบที่ยืนยัน
โดย `report_1562` (CENTER 78 คอลัมน์) และ `report_1597` (ARM 161 คอลัมน์)
คงชื่อ ลำดับ ชนิด nullability และ PK จาก PGDMP ของแต่ละตาราง
ไม่มี Source rows จริง ไม่มี FK ไป Source และไม่มี `_prisma_migrations`
ห้ามรัน SQL โดยตรงกับ i-Reporter/`irepodb` หรือใช้ `pg_restore --create`.

คำสั่ง `schema` สร้างโครงสร้างอย่างเดียว; `seed` สร้างข้อมูลจำลองแยกต่างหาก
ไม่สร้างบัญชีเว็บ/รหัสผ่านกลาง และยังไม่เชื่อม Backend/Prisma/API.

## ไฟล์และข้อกำหนด

| ไฟล์ | หน้าที่ |
|---|---|
| `source-schema.sql` | เฉพาะ CREATE TABLE + PK ที่ตรวจจาก schema-only PGDMP |
| `baseline.json` | Metadata ชื่อ/ลำดับ/ชนิด/PK, hashes ของ PGDMP และ DBML; ไม่มีแถวข้อมูล |
| `app-migrations/001-website.sql` | Website 6 ตาราง/6 FK, checks, identity และ indexes |
| `privileges.sql` | สิทธิ์ Web/Worker; Source-shaped tables มี SELECT เท่านั้น |
| `scripts/manage.mjs` | ตรวจ target และรัน schema/seed/verify แบบ transaction |
| `scripts/model.mjs` | Mapping ที่ยืนยันและ SQL generator ของ mock |
| `scripts/New-IsolatedMockCluster.ps1` | สร้างคลัสเตอร์ Windows ใหม่บน localhost, credential ใหม่ภายนอก Git |
| `checks/` | Unit, DB constraints, runtime denial และ integration checks |

ทดสอบด้วย Windows, PowerShell 7, Node 24.16.0 และ PostgreSQL client/server 18.4.
ไม่ต้องเพิ่ม npm dependencies. PostgreSQL ต้องมี `psql`, `pg_restore`, `initdb`,
`pg_ctl` ใน PATH; หรือส่ง `-PgBin` ให้ provisioner และตั้ง `PSQL_BIN`/
`PG_RESTORE_BIN` เป็น executable เต็ม path. CLI Node ใช้ได้ข้ามระบบ แต่
provisioner/ชุด integration PowerShell นี้ตรวจจริงเฉพาะ Windows.

## เครื่องใหม่: ตรวจต้นฉบับโดยไม่อ่านแถวจริง

รันจากโฟลเดอร์ `Code/` ที่ clone มา. รับ PGDMP สองไฟล์จากช่องทาง Local-only
แยกจาก Git ตามกฎโครงการ แล้วตรวจด้วย:

```powershell
node database/scripts/manage.mjs inspect-source --source-dir 'D:/private/source-reference'
node --test database/checks/database.test.mjs
```

`inspect-source` ตรวจ magic `PGDMP`, SHA-256, CREATE TABLE และ PK ของแต่ละไฟล์
ด้วย `pg_restore --schema-only --no-owner --no-privileges`. ไม่ใช้ `--data-only`
และไม่เชื่อม DB. หากไฟล์สลับ/เปลี่ยน ให้หยุดตรวจหลักฐาน; ห้ามแก้ baseline ให้ผ่านเอง.
เครื่องที่ไม่มีต้นฉบับยังสร้าง Mock จาก reviewed DDL ได้ แต่ต้องระบุว่าการเทียบ
PGDMP บนเครื่องนั้นยังไม่ได้ตรวจ. PDF/DBML/Hub ต้นฉบับรับแยกเช่นกัน ไม่ commit.

## 1. สร้างคลัสเตอร์ใหม่ที่แยกแน่นอน

ห้ามใช้ credential หรือ port ของ service i-Reporter เดิม. Provisioner ไม่แตะ
service เดิม และปฏิเสธ directory เดิม/port ที่ใช้งานอยู่/ชื่อ production.

```powershell
$mockRoot = Join-Path $env:LOCALAPPDATA 'cnc-dashboard-mock'
./database/scripts/New-IsolatedMockCluster.ps1 -Root $mockRoot -Port 55438 -Database 'CNC-_Inspection-_Trend_Dashboard'
$connection = Import-Clixml -LiteralPath (Join-Path $mockRoot 'connection.private.xml')
$env:PGPASSFILE = $connection.PassFile
```

สคริปต์สร้างคลัสเตอร์ใหม่ `listen_addresses=127.0.0.1`, SCRAM, role setup
ที่ไม่ใช่ superuser/CREATEDB/CREATEROLE, runtime NOLOGIN สอง role,
และ database ใหม่ที่ owner เป็น setup พร้อม marker `cnc-dashboard:mock:v1`.
เก็บ password แบบสุ่มเฉพาะ private directory ที่ ACL อนุญาตผู้ใช้ Windows ปัจจุบัน.
`pgpass.private`, private XML, server files/logs ห้ามใส่ Git/แนบรายงาน/แสดงค่า.
DB marker ใช้จำกัดการรัน ไม่ใช่หลักฐานความปลอดภัยเพียงอย่างเดียว: ต้องทราบ
ว่า host/port นี้เป็นคลัสเตอร์ Project/Mock ที่เพิ่งสร้างจริง.

ชื่อฐานมีตัวพิมพ์ใหญ่และเครื่องหมายขีด จึงต้องใช้ double-quoted identifier
เมื่อเขียน SQL เช่น `CREATE DATABASE "CNC-_Inspection-_Trend_Dashboard" ...`.
สคริปต์สร้างฐาน quote identifier ให้แล้ว; ส่ง connection/CLI เป็นชื่อเต็มตรงตัว
โดยใช้ shell quotes ตามตัวอย่าง. Guard รับชื่อโครงการนี้ตรงตัวเท่านั้น และชื่อ
QA ที่จำกัดรูปแบบ `cnc_mock_(qa|drift|rollback)_<14 digits>`; ยังคงตรวจ host,
port, owner, marker และสิทธิ์จริงทั้งหมด ไม่ได้ใช้ชื่อฐานยืนยันความปลอดภัยเพียงอย่างเดียว.

## 2. สร้าง schema อย่างเดียว

```powershell
node database/scripts/manage.mjs schema --host 127.0.0.1 --port 55438 --database "CNC-_Inspection-_Trend_Dashboard" --user cnc_mock_setup
node database/scripts/manage.mjs verify --host 127.0.0.1 --port 55438 --database "CNC-_Inspection-_Trend_Dashboard" --user cnc_mock_setup
```

ตรวจ target จริงก่อนทุก mutation: explicit host/port/name/user, server address,
database owner, marker, setup attributes และ runtime role attributes/membership.
ตรวจซ้ำใน transaction พร้อม advisory lock. Schema สร้างทั้งแปดตารางใน transaction
เดียว; error ทำให้ rollback. รันซ้ำตรวจ checksum ที่ table comment และ catalog
โดยไม่เพิ่มตาราง metadata. พบ partial schema/schema drift/checksum ต่างต้องหยุด
review; ไม่แก้หรือ drop อัตโนมัติ. อย่าแก้ไฟล์ migration ที่ apply แล้วเพื่อให้ผ่าน
ควรเสนอ migration ใหม่พร้อมขั้นตรวจภายในแผนที่อนุมัติ.

## 3. Seed Mock แยกต่างหาก

```powershell
node database/scripts/manage.mjs seed --host 127.0.0.1 --port 55438 --database "CNC-_Inspection-_Trend_Dashboard" --user cnc_mock_setup
node database/scripts/manage.mjs verify --with-seed --host 127.0.0.1 --port 55438 --database "CNC-_Inspection-_Trend_Dashboard" --user cnc_mock_setup
```

Mock ชุดนี้เท่านั้น: **23–27 ต.ค. 2026**, CENTER30 + ARM30 คัน/วัน
= 150 แถว/Section รวม300. Model คือ `MOCK-CENTER`/`MOCK-ARM` อย่างละ1 Model
ทำให้แต่ละวันหลังกรอง Model ยังได้30คัน. Serial `MOCK-<SECTION>-001` ถึง030
ซ้ำข้ามวันได้ แต่ไม่สร้างความสัมพันธ์ระหว่าง Section. PK 1–150 แยกแต่ละตาราง.
Registration เป็น Bangkok wall-clock `timestamp without time zone` เวลา08:01–08:30.

CENTER ครบ14จุด (7 Measurement/7 Choice), ARMครบ35จุด (29/6).
Measurement ทุกจุดมี Actual/STD/MIN/MAX, STD เป็น TEXT `MOCK 0 +/- 1`,
MIN=-1, MAX=1, Actual เป็น Decimal -1.2 ถึง1.2 และคันแรกมี Actual=0.
Choice ทุกช่องมี0/1 อย่างละ15ต่อวัน: CENTER numeric, ARM text.
**ค่าทั้งหมดเป็นสเปกและผลสมมติ ไม่ใช่ค่า CNC จริงหรือข้อกำหนดผลิตภัณฑ์.**
ช่อง source ที่ไม่ได้ใช้ใน Mapping ยังอยู่ครบ และช่อง optional อื่นเป็น null.

Seed รับได้เฉพาะสองตารางว่างที่ยังไม่มี seed marker หรือข้อมูลเดิมที่เท่ากับ
ชุด mock ทุกคอลัมน์ทุกแถวพร้อม checksum เดิม. ไม่ truncate/delete/update/upsert.
ข้อมูลอื่น/ข้อมูลต่าง/seed ที่ลบไปบางส่วนทำให้หยุด; ไม่มี automatic reset.
จำนวน5วัน/30คันนี้ไม่ใช่ข้อจำกัดระบบจริง และยังไม่ทดสอบตรรกะคัดรถของ API.

## 4. ตรวจรับและตรวจการรันซ้ำ

```powershell
node --test database/checks/database.test.mjs
./database/checks/Test-MockDatabase.ps1 -ConnectionFile (Join-Path $mockRoot 'connection.private.xml')
```

Integration จะตรวจ data_directory และ marker ของคลัสเตอร์ก่อนสร้าง DB ทดสอบ
ชื่อ `cnc_mock_qa_*`, `cnc_mock_drift_*`, `cnc_mock_rollback_*` ในคลัสเตอร์นี้เท่านั้น.
ตรวจติดตั้งจากว่าง, schema ไม่ seed, seed/schema replay, ปฏิเสธข้อมูล/DDL ต่าง,
atomic rollback และปฏิเสธ `irepodb` ก่อนเชื่อมต่อ. เก็บ DB ทดสอบไว้ตรวจหลักฐาน;
drift/rollback databases ตั้งใจไม่พร้อมใช้งาน ห้ามเอาไปต่อ Backend.

`verify` ตรวจ catalog/PK/Source defaults/8 tables/6FK ที่ตรงปลายทางจริง/checks,
roles/grants และ `SET ROLE` ทดลอง SELECT สำเร็จ แต่ INSERT/UPDATE/DELETE/
TRUNCATE/ALTER/CREATE ถูกปฏิเสธ. ทดสอบ constraints ด้วยข้อมูลสังเคราะห์ใน
transaction ที่ rollback พร้อมใช้ IDs คงที่เพื่อไม่ขยับ identity sequences.
`--with-seed` เทียบทุกคอลัมน์ทุกแถวกับ expected mock ทั้งสองทิศทาง.
ควรรัน `verify` เฉพาะฐาน Mock ชุดนี้: fixtures ใช้ negative IDs และชื่อผู้ใช้
ทดสอบ ซึ่งอาจชนข้อมูล mock ที่ทีมเพิ่มเองภายหลัง; ห้ามใช้กับข้อมูล production.

QA อิสระควรเทียบ Mapping กับ Hub §§4–5 และ PGDMP แต่ละไฟล์อีกครั้ง,
ตรวจ30คัน/5วัน/Point completeness/0 valid/Choice distribution, actual runtime
login เมื่อมีในขั้นถัดไป, และทดสอบ negative/missing/dedup/date cases ของ API
ใน Phase 1.0-04. ยังไม่มี Prisma migration/introspection/client integration,
last-active-admin locking, application auth, backup/restore drill, production
deploy หรือ performance benchmark ในขั้นนี้.

## Runtime credentials และการหยุด/เปิดใหม่

`cnc_web_runtime`/`cnc_worker_runtime` เป็น NOLOGIN group roles; การตรวจครั้งนี้ใช้
SET ROLE. ขั้น API ค่อยสร้าง login ส่วนตัวและ grant **เฉพาะ** group ที่ต้องใช้;
ห้ามให้ setup/owner/admin/superuser/pg_write_all_data แก่ runtime login.
Source ทั้งสองมีเพียง SELECT; Website grants แยกตามหน้าที่ใน `privileges.sql`.
ไม่มี DELETE users/batches/activity/system errors, ไม่มี UPDATE system errors.
สิทธิ์ DELETE user_import_errors เฉพาะ worker สำหรับ retention ที่อนุมัติ;
ยังไม่มี purge job. Application ยังต้องตรวจ Admin/Viewer ที่ server ทุก request.
แนวทางสิทธิ์อ้างอิง [PostgreSQL GRANT](https://www.postgresql.org/docs/18/sql-grant.html)
และ [initdb](https://www.postgresql.org/docs/18/app-initdb.html).

```powershell
# หยุดเฉพาะคลัสเตอร์ที่ path ตรงกับ private XML นี้
& $connection.PgCtl -D $connection.DataDirectory -m fast -w stop
# เปิดใหม่โดยไม่รอ process tree ของ postgres (PowerShell 7 / Windows)
$ctlArgs = @('-D', ('"'+$connection.DataDirectory+'"'), '-l', ('"'+(Join-Path $mockRoot 'postgres.log')+'"'), '-w', 'start')
$ctl = Start-Process -FilePath $connection.PgCtl -ArgumentList $ctlArgs -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $mockRoot 'pgctl.stdout.log') -RedirectStandardError (Join-Path $mockRoot 'pgctl.stderr.log')
$ctl.WaitForExit()
if ($ctl.ExitCode -ne 0) { throw 'Mock server start failed' }
```

ไม่มี script ลบ/reset/rollback แบบทำลายข้อมูล. หาก migration ล้มเหลว transaction
rollback เอง; หากต้องย้อนงานที่ commit แล้ว ให้เก็บหลักฐานและเสนอขั้นแก้เฉพาะ.
ไม่คัดลอก backup/credential/database files เข้า Code และไม่ใช้ Prisma push/reset/
migrate dev/deploy กับฐานนี้โดยพลการ. การ commit/push ต้องได้รับอนุมัติแยก.

## ผลตรวจส่งมอบ 27 ต.ค. 2026

Owner แชท4 — READY FOR REVIEW ภายใน Phase 1.0-02.

- PGDMP schema-only/hash ตรงทั้ง2ไฟล์: CENTER78/ARM161, PK `rep_top_id`.
- ฐานหลัก `127.0.0.1:55438/CNC-_Inspection-_Trend_Dashboard`, owner `cnc_mock_setup`,
  PostgreSQL18.4 ในคลัสเตอร์ใหม่ที่แยกจาก service เดิม.
- Private metadata อยู่ที่
  `C:/Users/trainee_IT/AppData/Local/cnc-dashboard-mock-20261027-ready/connection.private.xml`;
  ไม่มี credential ใน Code/Hub. คลัสเตอร์นี้เปิดอยู่เพื่อ QA; ไม่เปิดออก network.
- ตรวจ8ตาราง/6FK, exact source columns/types/order/nullability/PK, website
  columns/identities/checks/uniques/FK, source runtime SELECT และ denied DML/DDL ผ่าน.
- 23–27ต.ค.2026: CENTER30+ARM30/วัน รวม300; Choice0/1อย่างละ15/วัน,
  Measurementครบทุกค่าตาม mapping พร้อม0และoutlierสังเคราะห์; website rows=0.
- Unit4 tests, `npm run lint`, `schema`, `seed`, `verify --with-seed` และ replay ผ่าน.
  Integration ตรวจบนฐานว่างอีกฐานในเครื่องเดียวกัน ผ่าน seed drift/DDL drift/
  atomic rollback/target refusal. ยังไม่ใช่ผลทดสอบเครื่องอื่นหรือ QA อิสระ.
- คลัสเตอร์ทดลองก่อนแก้ตัวเรียก pg_ctl สอง directory (`...20261027` และ
  `...20261027-verified`) ถูกหยุดแล้ว ไม่มีการสร้าง schema/seed ในสองตัวนั้น;
  อยู่นอก Git และไม่ใช่ฐานส่งมอบ. ไม่ลบ/แก้ service PostgreSQL เดิม.
- ไม่มี Commit/Push/Hub update/เปลี่ยนกฎ AGENTS; ผู้ประสานงานรวม Hub หลังรับผล.
  ยังไม่มี API/Auth/Prisma integration หรือ performance/restore QA.
- เปลี่ยนชื่อฐานตามคำสั่งผู้ใช้แล้วโดยใช้ `ALTER DATABASE ... RENAME TO`:
  OID16389 เดิม, fingerprint โครงสร้าง/ข้อมูล/constraints/ACL ก่อน–หลังตรงกัน,
  8ตาราง/6FK/300แถวครบ. ไม่มี session ค้างหรือการ terminate session;
  ฐานอื่นไม่เปลี่ยน และ private connection metadata ใช้ชื่อใหม่แล้ว.
  ไม่แก้ pgAdmin settings หรือ Hub ในงานเปลี่ยนชื่อนี้.
