const descriptions = {
  blocked: 'พบปัญหาความเข้ากันได้ของ Form ในสถานี ', table: 'ตรวจพบตารางใหม่ในสถานี ',
  columns: 'ตรวจพบการเปลี่ยนแปลงคอลัมน์ในสถานี ', added: 'ตรวจพบการเพิ่มคอลัมน์ในสถานี ',
  version: 'ตรวจพบ Form เวอร์ชันใหม่ในสถานี ', structure: 'ตรวจพบการเปลี่ยนแปลง Form ในสถานี ',
};

export function changeSummary(station: string, kind: keyof typeof descriptions) {
  return descriptions[kind] + station;
}
