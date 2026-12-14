const descriptions = {
  blocked: 'พบปัญหาการอ่านข้อมูลเพื่อซิงค์ในสถานี ', table: 'ตรวจพบตารางใหม่ในสถานี ',
  columns: 'ตรวจพบการเปลี่ยนแปลงคอลัมน์ในสถานี ', added: 'ตรวจพบการเพิ่มคอลัมน์ในสถานี ',
  removed: 'ตรวจพบการลบคอลัมน์ในสถานี ',
  version: 'ตรวจพบแบบตรวจเวอร์ชันใหม่ในสถานี ', structure: 'ตรวจพบการเปลี่ยนแปลงโครงสร้างข้อมูลในสถานี ',
};

export function changeSummary(station: string, kind: keyof typeof descriptions) {
  return descriptions[kind] + station;
}
