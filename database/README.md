# ฐานข้อมูล Mock — Phase 1.0-02

## สถานะ Active Mock (4 พ.ย. 2026) — Live Demo v4

**ข้อมูล Mock ปัจจุบันที่รันบน Development** เป็นชุดสังเคราะห์ v4 ไม่ใช่ข้อมูล i-Reporter Production และไม่ได้แทนที่กฎการตรวจหรือ Schema: CENTER `report_1562` 2,400 แถว, ARM `report_1597` 1,800 แถว. หน้า Live ล่าสุด 30 คันข้าม Model ต่อ Line แสดง CENTER **23 OK / 7 NG** และ ARM **24 OK / 6 NG** พร้อม NG ต่อเนื่อง/หลายจุดสำหรับทดสอบ Drawer และ Ranking.

v4 สร้างจากข้อมูลสังเคราะห์ Model/Serial/เวลา/Spec ตาม `scripts/model-v3.mjs` ก่อนปรับ **เฉพาะค่า Actual และ Choice** ของตาราง expected ชั่วคราวตาม `scripts/live-demo-v4.mjs`. การแทนข้อมูลสองตารางทำบน Local isolated Mock ที่ตรวจ DB name/owner/marker/port/OID/fingerprint จาก Backup แล้วเท่านั้น; มี `pg_dump -Fc` ก่อนเปลี่ยน และทดลอง `pg_restore` ไป QA database แยกพร้อมเทียบ Hash ทุกแถวจริง **ก่อน** ทำ atomic DELETE+INSERT ภายใน Transaction เดียว. เก็บ Archive/QA/SQL Evidence เฉพาะ Private Folder **นอก Git**. Website tables (Users, Login, Import, Errors) และ Source Schema/ACL ไม่เปลี่ยน.

ข้อควรระวัง: ชุดคำสั่ง `manage.mjs seed/replace-seed --with-seed` ในเอกสารรุ่นแรกด้านล่างเป็น **historical fixture contract** (150/150) ไม่รองรับ Active Mock v4 (2400/1800). **ห้ามใช้คำสั่ง reset/replace-seed จากรุ่นเก่ากับฐานปัจจุบัน** และห้ามตีความว่า Mock สามารถแก้/ล้าง Source ของโรงงานได้. `scripts/live-demo-v4.mjs` เป็นเพียง SQL Generator ของตารางชั่วคราว ไม่มีฟังก์ชันเชื่อม DB หรือแก้ข้อมูลโดยตรง; การเปลี่ยน Mock ครั้งต่อไปต้องมี Backup, verified QA restore, approved target guard, dry-run และ audit ใหม่ทุกครั้ง.

---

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
| `scripts/manage.mjs` | ตรวจ target และรัน schema/seed/replace-seed/verify แบบ transaction |
| `scripts/model.mjs` | Mapping ที่ยืนยันและ SQL generator ของ mock |
| `fixture-profile.json` | โมเดลที่พบจริง, รูปแบบเลขรถที่ปรับแล้ว และค่า Actual/Spec สังเคราะห์; ไม่มีเลขรถหรือแถวจริง |
| `scripts/Start-MockDatabase.ps1` | เปิดคลัสเตอร์เดิมหรือใช้ตัวที่กำลังทำงาน; ไม่สร้างบัญชี/รหัสหรือเปลี่ยน auth |
| `scripts/Initialize-WebDbLogin.ps1` | ตรวจเป้าหมายและเตรียม/ใช้ซ้ำ role เว็บของ Mock แบบไม่ถามรหัส |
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
**ต้องให้ผู้ใช้อนุมัติชื่อฐาน/บัญชี/การสร้างรหัสและรูปแบบ auth ก่อนใช้ provisioner**;
การอนุมัติ seed หรือ clone ไม่ใช่อนุมัติสร้าง credential ใหม่.
คำสั่งนี้สำหรับติดตั้งใหม่ที่อนุมัติแล้วเท่านั้น ไม่ใช้เปิดคลัสเตอร์ปัจจุบันหลัง restart.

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
= 150 แถว/Section รวม300. CENTER มี4โมเดลย่อยตามต้นฉบับ แบ่ง4/16/6/4คัน/วัน;
ARM มี3โมเดล แบ่ง9/19/2คัน/วัน รวมโมเดล20T/35Tที่พบจริง.
ชื่อโมเดลคงหมวดผลิตภัณฑ์จริง ไม่มีคำว่า MOCK; รายการอยู่ใน `fixture-profile.json`.
จำนวน30คือรวมทุกโมเดลของ Section; หลังเลือกแต่ละโมเดลแสดงตามจำนวนที่มี.
เลขรถเปลี่ยน prefix ตัวอักษรและตัวเลขท้าย แต่คงโครงรูปและความยาวจากต้นแบบ;
ไม่ใช้เลขรถจริง ไม่สร้างความสัมพันธ์ระหว่าง Section. PK สังเคราะห์อยู่ในช่วง
1,900,000,001–1,900,000,150 และ1,950,000,001–1,950,000,150.
Registration เป็น Bangkok wall-clock `timestamp without time zone` เวลา08:01–08:30.

CENTER ครบ14จุด (7 Measurement/7 Choice), ARMครบ35จุด (29/6).
Measurement ทุกจุดมี Actual/STD/MIN/MAX. ใช้รถต้นแบบที่ครบทั้งคันเพียงrecordเดียว
ต่อโมเดลหลัง Dedup ล่าสุดตาม Model/Serial/Registration Day; ไม่เอา Spec คนละคัน
มาประกอบกัน. เลื่อน nominal ของ STD และ MIN/MAX ด้วย offset สังเคราะห์ชุดเดียวกัน;
Actual เปลี่ยนค่าและกระจายรอบค่าที่ปรับแล้ว ไม่คัดลอกผลวัดจริง.
STD คงรูปแบบข้อความ/เครื่องหมาย/หน่วยที่พบในแหล่งอ้างอิง, SQL type ยังคงTEXT.
Choice ใช้0/1เท่านั้น มีทั้งสองค่าต่อโมเดล/วัน: CENTER numeric, ARM text.
จำนวนNGเป็นข้อมูลจำลองสำหรับตรวจ UI ไม่ใช่สถิติคุณภาพการผลิต.
**ค่าทั้งหมดเป็นสเปกและผลสมมติ ไม่ใช่ค่า CNC จริงหรือข้อกำหนดผลิตภัณฑ์.**
ช่อง source ที่ไม่ได้ใช้ใน Mapping ยังอยู่ครบ และช่อง optional อื่นเป็น null.

Seed รับได้เฉพาะสองตารางว่างที่ยังไม่มี seed marker หรือข้อมูลเดิมที่เท่ากับ
ชุด mock ทุกคอลัมน์ทุกแถวพร้อม checksum เดิม. ไม่ truncate/delete/update/upsert.
ข้อมูลอื่น/ข้อมูลต่าง/seed ที่ลบไปบางส่วนทำให้หยุด; ไม่มี automatic reset.
จำนวน5วัน/30คันนี้ไม่ใช่ข้อจำกัดระบบจริง และยังไม่ทดสอบตรรกะคัดรถของ API.

### เปลี่ยน mock เดิมที่ผู้ใช้อนุมัติให้แทนโดยเฉพาะ

`seed` ไม่ลบข้อมูลเดิม. ใช้ `replace-seed` เฉพาะเมื่อได้รับอนุมัติเปลี่ยน mock,
สำรองสองตารางด้วย `pg_dump -Fc -t public.report_1562 -t public.report_1597`,
เก็บ archive นอก Git และทดลอง restore ไปฐานตรวจแยกด้วยบัญชีที่อนุมัติแล้ว.
ห้ามใช้ `--create` หรือ restore ไปฐานโปรเจ็กต์/irepodb. ตรวจ archive checksum,
จำนวน, fingerprint ทุกแถวและ seed markers ตรงกับฐานก่อนเปลี่ยน.
Database owner จัดทำ private manifest จากผลตรวจจริง ประกอบด้วย
`kind=cnc-mock-backup-v1`, `verifiedRestore=true`, database/OID/host/port,
absolute backupPath, SHA256 และ beforeState ของทั้ง2ตาราง (rows/digest/marker).
ห้ามตั้ง verifiedRestore=true โดยยังไม่ restore ตรวจ; ไม่ส่ง archive/manifest เข้า Git.

```powershell
node database/scripts/manage.mjs replace-seed --dry-run --backup-manifest 'C:/private/backup-manifest.private.json' --host 127.0.0.1 --port 55438 --database 'CNC-_Inspection-_Trend_Dashboard' --user cnc_mock_setup
# หลังตรวจ dry-run และยืนยันว่าเป็น mock ชุดที่อนุมัติ
node database/scripts/manage.mjs replace-seed --backup-manifest 'C:/private/backup-manifest.private.json' --host 127.0.0.1 --port 55438 --database 'CNC-_Inspection-_Trend_Dashboard' --user cnc_mock_setup
```

คำสั่งตรวจ backup checksum/target/OID/row fingerprints ก่อน DELETE, lock เฉพาะ
สองตารางและใช้ transaction เดียว. ถ้าข้อมูลเปลี่ยนหลัง backup จะปฏิเสธ.
DELETE+INSERT เฉพาะ2ตาราง; error ย้อน transaction ทั้งหมด และ `--dry-run`
rollback เสมอ. ไม่แก้ Website/GRANT/auth. หลัง commit แล้ว backup-manifest เดิม
ใช้ซ้ำไม่ได้เพราะข้อมูลเดิมต่าง; `seed` ใหม่ใช้ตรวจ replay ได้.
หากต้องย้อนหลัง commit ให้คืนค่าจาก archive ที่ตรวจแล้วผ่านฐานพักและ transaction
ที่ review เฉพาะข้อมูลสองตาราง โดยเทียบสถานะก่อน/หลัง ห้าม restore --clean/drop
หรือแก้ grants อัตโนมัติ. การสลับข้อมูลย้อนต้องได้รับอนุมัติเฉพาะเช่นกัน.

## 4. ตรวจรับและตรวจการรันซ้ำ

```powershell
node --test database/checks/database.test.mjs
./database/checks/Test-MockDatabase.ps1 -ConnectionFile (Join-Path $mockRoot 'connection.private.xml') -ExistingSnapshotOnly
```

`-ExistingSnapshotOnly` ตรวจ schema/seed replay/verify ในฐานปัจจุบัน ไม่มีการ
สร้างฐาน/บัญชีหรือเปลี่ยน auth. โหมดเต็มที่ไม่ใส่ switch นี้ใช้เฉพาะเครื่องทดสอบ
ที่อนุมัติบัญชี/สิทธิ์ไว้แล้ว; ไม่ใช้กับข้อยกเว้น trust ที่จำกัดเพียงฐานปัจจุบัน.
โหมดเต็มจะตรวจ data_directory และ marker ของคลัสเตอร์ก่อนสร้าง DB ทดสอบ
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
last-active-admin locking, application auth, production-size backup/recovery, production
deploy หรือ performance benchmark ในขั้นนี้.

## Runtime credentials และการหยุด/เปิดใหม่

`cnc_web_runtime`/`cnc_worker_runtime` เป็น NOLOGIN group roles; การตรวจเดิมใช้
SET ROLE. Phase Login/Users ใช้ login `cnc_web_app` ที่มีสิทธิ์เฉพาะของตน
โดยไม่เป็นสมาชิกของ group เหล่านี้;
ห้ามให้ setup/owner/admin/superuser/pg_write_all_data แก่ runtime login.
Source ทั้งสองมีเพียง SELECT; Website grants แยกตามหน้าที่ใน `privileges.sql`.
ไม่มี DELETE users/batches/activity/system errors, ไม่มี UPDATE system errors.
สิทธิ์ DELETE user_import_errors เฉพาะ worker สำหรับ retention ที่อนุมัติ;
ยังไม่มี purge job. Application ยังต้องตรวจ Admin/Viewer ที่ server ทุก request.
แนวทางสิทธิ์อ้างอิง [PostgreSQL GRANT](https://www.postgresql.org/docs/18/sql-grant.html)
และ [initdb](https://www.postgresql.org/docs/18/app-initdb.html).

### การเตรียม DB login สำหรับเว็บบน Mock เครื่องนี้

ผู้ใช้อนุมัติให้สร้าง role `cnc_web_app` แยกจาก setup โดย bootstrap ใช้สิทธิ์
provisioner ที่มีอยู่ ไม่ถามรหัสและไม่หมุน/เขียนทับรหัสเมื่อรันซ้ำ:

```powershell
pwsh -NoProfile -File database/scripts/Initialize-WebDbLogin.ps1
```

สคริปต์ค้น metadata ของคลัสเตอร์ Mock ที่รู้จักโดยอัตโนมัติ ถ้าพบไม่ตรงหนึ่งชุด
ให้ผู้ดูแลระบุ `-ConnectionFile` ของเครื่องนั้น; ตรวจ host/port/data directory,
owner/marker, 8 tables/6 FK/78+161 columns และสิทธิ์ provisioner ก่อนแก้.
หากไม่มี provisioner passfile หรือสิทธิ์จริง สคริปต์หยุดพร้อมแจ้งสาเหตุ โดยไม่
ถาม password, สร้าง superuser หรือปรับบัญชีผู้อื่น. เริ่มจากไฟล์ env หรือ role
ที่มีอยู่จะใช้ซ้ำเมื่อ role marker, target, file ACL, password login และสิทธิ์ตรง;
หาก role เดิมไม่ใช่ของ bootstrap หรือไฟล์หาย/ไม่ตรง ให้หยุดโดยไม่ rotate.

ไฟล์ `apps/backend/.env.database.local` ถูก `.gitignore` และจำกัด ACL เฉพาะ
ผู้ใช้ Windows ปัจจุบัน; มีคีย์ `DATABASE_URL` สำหรับ role เว็บเท่านั้น.
ห้ามพิมพ์/แชร์ค่าคีย์หรือใส่ไฟล์นี้ใน Git. ส่วนคีย์เว็บอื่นเป็นความรับผิดชอบ
Backend ในไฟล์ของ Backend เอง เช่น `JWT_ACCESS_SECRET`, `CSRF_SIGNING_SECRET`,
`PUBLIC_APP_ORIGIN`, `COOKIE_SECURE`, `SHARED_LOGIN_PASSWORD_FILE`,
`JWT_ISSUER`, `JWT_AUDIENCE`; ให้ Backend โหลดไฟล์ทั้งสองโดยไม่เขียนทับกัน.
สคริปต์นี้ยังไม่ได้ผูกกับการเริ่มเว็บ; Backend ต้องเชื่อม bootstrap เข้า startup
ตาม workflow ที่ผู้ใช้อนุมัติ และใช้ `DATABASE_URL` ของ role เว็บเท่านั้น.

บนเครื่องนี้ role เว็บเป็น LOGIN แบบ SCRAM, NOINHERIT และไม่มี membership,
SUPERUSER, CREATEDB, CREATEROLE, REPLICATION หรือ BYPASSRLS. HBA อนุญาต
role นี้เฉพาะ `127.0.0.1/32` และฐานโครงการ; reject ฐาน/ที่อยู่อื่นสำหรับ role นี้.
Source สองตารางมี SELECT เท่านั้น; `users` และ `user_sessions` มี SELECT/INSERT/
UPDATE, `activity_logs` มี SELECT/INSERT, และมี USAGE เฉพาะสอง sequence ที่ต้องใช้.
ไม่มี DELETE users, ไม่มีสิทธิ์ table Bulk/System Errors ในช่วงนี้. Backend ยังคง
บังคับ RBAC และ server-side checks. Setup role แบบ trust เฉพาะเครื่องนี้คงเดิม.

Guard ตรวจ effective `MAINTAIN` ของ PostgreSQL 18 ด้วย และปฏิเสธสิทธิ์นี้บน
ทุกตารางสำหรับ role เว็บ. ตรวจ regression โดยจำลองผล catalog เฉพาะใน transaction
แล้ว rollback โดยไม่ GRANT สิทธิ์จริง:

```powershell
pwsh -NoProfile -NonInteractive -File database/checks/Test-WebDbPrivilegeGuard.ps1 -ConnectionFile 'C:/private/mock/connection.private.xml'
```

เครื่องอื่นยังไม่ได้ทดสอบจริง. ก่อน provision ต้องมี PostgreSQL และ provisioner
ที่มีสิทธิ์จัด role/grant และเขียน HBA ได้จริง รวมถึงผู้ใช้อนุมัติบัญชีและ security
ของเป้าหมายนั้น; production ต้องอนุมัติและออกแบบ provisioning แยก ไม่ใช่การรัน
สคริปต์นี้แทน production deployment. ไม่มีสคริปต์ใดสร้างสิทธิ์จากความว่างเปล่า.

เครื่องนี้ใช้ trust เฉพาะ setup→ฐานนี้→127.0.0.1/32 ตามที่ผู้ใช้สั่ง;
setup ไม่มี password. ไม่เปลี่ยนข้อยกเว้นนี้หรือใช้เป็น default ของเครื่องอื่น.
โปรแกรมบนเครื่องที่เข้าถึงพอร์ตสามารถใช้ role เจ้าของฐานนี้ได้; ไม่ใช่ runtime login.

หลังเริ่ม Windows ใหม่ ให้เปิดคลัสเตอร์เดิมด้วยคำสั่งต่อไปนี้จาก Code:

```powershell
./database/scripts/Start-MockDatabase.ps1 -ConnectionFile 'C:/private/mock/connection.private.xml'
```

สคริปต์เช็ก pg_ctl status; ถ้าเปิดอยู่จะไม่ stop/restart. ถ้าปิดจึงตรวจ port ว่าง
และเปิด pgdata เดิม, ตรวจ PID ของ listener/target/marker และรัน verify-with-seed.
ไม่มี initdb/การตั้ง Windows service/Task Scheduler/สร้างหรือเปลี่ยน credential.
เครื่องอื่นส่ง private XML ของเครื่องนั้น และใช้วิธี auth ที่ผู้ใช้อนุมัติ; ไม่คัดลอก
credential/path จากเครื่องนี้. อย่าหยุดฐานเมื่อมี client/transaction/งานอื่น;
การทดสอบหยุด–เปิดจริงหรือ OS restart ต้องจัดเวลาที่ไม่มีงานและได้รับอนุมัติ.
pgAdmin ให้ผู้ใช้ตรวจ GUI เอง: host127.0.0.1, port55438, databaseตามชื่อข้างต้น,
user cnc_mock_setup, เครื่องนี้ไม่ต้องใส่ password. ไม่รับรอง GUI จากผล psql.

ไม่มี script ลบ/reset/rollback แบบทำลายข้อมูล. หาก migration ล้มเหลว transaction
rollback เอง; หากต้องย้อนงานที่ commit แล้ว ให้เก็บหลักฐานและเสนอขั้นแก้เฉพาะ.
ไม่คัดลอก backup/credential/database files เข้า Code และไม่ใช้ Prisma push/reset/
migrate dev/deploy กับฐานนี้โดยพลการ. การ commit/push ต้องได้รับอนุมัติแยก.

## ผลตรวจรอบปรับ Mock 27 ต.ค. 2026

Owner แชท4 — READY FOR REVIEW; ผู้ประสานงานตรวจและดูแล Commit/Push/Hub.

- ตรวจ PGDMP แต่ละไฟล์และ schema เดิม CENTER78/ARM161, PK INTEGER,
  source timestamp without time zone, 8ตาราง/6FK และ runtime SELECT-only.
- ผู้ใช้อนุญาตอ่านค่าจริงเฉพาะรอบนี้ จึง restore เฉพาะฐานอ้างอิงชั่วคราวที่แยก
  และไม่มี PUBLIC CONNECT; ไม่ restore แถวจริงลงฐานโครงการหรือ irepodb.
  ตรวจ30แถว CENTER/151แถว ARM ในต้นฉบับ; โมเดล4/3ตามลำดับ.
- ต้นแบบหลัง Dedup และตรวจครบทั้งคันต่อโมเดลมี CENTER4/16/6/4 record,
  ARM36/83/6 record. ใช้1 recordที่ครบทุกจุดต่อโมเดลก่อนปรับค่า;
  ไม่ย้อนเอกสารเก่าของรถที่ record ล่าสุดไม่ครบและไม่ประกอบ Spec ข้ามคัน.
- fixture-profile เก็บเฉพาะชื่อหมวดโมเดล, รูปแบบเลขรถที่ปรับแล้ว และตัวเลข
  สังเคราะห์. ไม่เก็บเลขรถจริง/rep_top_idจริง/แถวจริง/ข้อมูลผู้ตรวจ.
  ตรวจในฐานอ้างอิงว่า serial/PK/Actual/STD/MIN/MAX ใหม่ไม่ซ้ำต้นฉบับ
  ในคอลัมน์ที่เทียบ; Choice0/1ตั้งใจใช้รหัสมาตรฐานเดิม.
- Backup mock เดิมเฉพาะ2ตารางอยู่ local-only นอกGit พร้อม manifest/checksum;
  ทดลอง restore แล้ว150+150แถวและ fingerprints/markersตรงกัน.
  ทดลอง error หลัง DELETE+INSERT ทั้ง2ตารางแล้ว rollback คืนmockเดิมครบ.
  ฐานพักอ้างอิง/ตรวจbackupของงานนี้นำออกหลังตรวจowner/markerและไม่มีsession;
  คงarchive/manifestสำหรับตรวจย้อนหลัง ไม่ลบPGDMPต้นฉบับหรือข้อมูลผู้ใช้.
- เปลี่ยนเฉพาะ mock2ตารางด้วย transaction, 5วัน×CENTER30+ARM30/วัน;
  ทุกโมเดลมีทุกวันและทุกจุดครบ. ไม่เปลี่ยน website data/sequences/schema/ACL/auth.
- คงฐาน `CNC-_Inspection-_Trend_Dashboard` ที่127.0.0.1:55438 OID16389;
  ไม่มีการเปลี่ยนบัญชี/รหัส/pg_hba หรือ service เดิม.
- Startup script มีสาขาไม่หยุดฐานที่ทำงานอยู่; รอบนี้มีclient2sessionจึงไม่หยุด
  หรือrestart. การเริ่มหลังOS restartจริงและpgAdminGUIยังรอผู้ใช้ตรวจ;
  ไม่รับรองการใช้งานเครื่องอื่น/API/runtime login/production performance.
- Unit5 tests, lint, PowerShell syntax, schema/seed replay, verify-with-seed และ
  Start-MockDatabase ในสาขา already-running ผ่าน. ตรวจWebsite data/identity
  sequences/schema/tableACLก่อน–หลังตรงกัน; pg_hbaและฐานอื่นเดิมไม่เปลี่ยน.
- ค่าจำลองรักษาลักษณะระดับค่า/รูปแบบจากต้นแบบที่ตรวจ แต่ถูกปรับ nominal/
  ผลวัด/เลขรถเพื่อการสาธิต ไม่ใช่ข้อกำหนดทางวิศวกรรมหรือสถิติ production.

## Mock Profile v3 — STAGED (29 ต.ค. 2026)

ผู้ใช้ต้องการข้อมูลจำลองมากกว่า 100 คัน **ต่อ Model/วัน** แล้วเลือก
**30 คันล่าสุด** หลังกรอง Section/วัน/Model, Dedup และตรวจข้อมูลครบตาม §33.3.

- `fixture-profile-v3.json` และ `scripts/model-v3.mjs` เป็น **STAGED**:
  CENTER 4 Models × 120 × 5 = **2,400 แถว**;
  ARM 3 Models × 120 × 5 = **1,800 แถว**, รวม **4,200 แถว**.
- `checks/mock-profile-v3.test.mjs` ตรวจ v3 แยกจาก Baseline v2.
- `fixture-profile.json`, `scripts/model.mjs` และ `scripts/manage.mjs` ยังคงเป็น
  Baseline v2 เพื่อไม่ให้ `verify --with-seed`/Startup เดิมเสียก่อนสลับจริง.
- การ Apply v3 ต้องมี Archive ที่ Restore Trial ผ่านใน QA DB และ
  Verified Manifest ตาม Guard ของ `replace-seed`, ทำ Dry-run ก่อน Apply,
  แล้ว QA แต่ละโมเดลแต่ละวันครบ 30 คัน.
- ขณะนี้ Project/Mock DB ยังมี 150 แถว/Section (v2); ห้ามอ้างว่า v3 Apply แล้ว.

## Mock v3 — APPLIED to isolated Project/Mock (30 Oct 2026)

**สถานะล่าสุดแทนหัวข้อ STAGED ก่อนหน้า**: after a verified UTF8 backup restore
trial and guarded dry run, the Project/Mock PostgreSQL database on
127.0.0.1:55438 was updated with the transaction-protected replace-seed command.
Post-apply verify --with-seed passed. The active files are fixture-profile.json,
scripts/model.mjs and checks/database.test.mjs (v3); staged v3 counterparts are
retained as historical source snapshots.

- CENTER = 4 models × 120 vehicles/day × 5 days = **2,400 rows**.
- ARM = 3 models × 120 vehicles/day × 5 days = **1,800 rows**.
- **7 models × 5 dates = 35 Backend selection cases**: each returned exactly
  30 latest complete vehicles from the *live Project/Mock DB*.
- Source i-Reporter Production was never modified. Keep original v2 backup and
  verified restore manifest outside Git. No automatic retention or sync.
- For System Errors (Phase06), the isolated mock needs a **column-only SELECT grant**
  to the web login; reviewed operator script:
  `scripts/Enable-SystemErrorReportRead.sql`. It grants 9 safe columns and denies
  full access to raw message, technical detail, user ID. Apply only with the
  checked local Mock database identity and operator authorization. It does not
  modify database/privileges.sql baseline schema checksum.
- The Phase06 user acceptance of actual Desktop/Mobile visuals remains OPEN.
