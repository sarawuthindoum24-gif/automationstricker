# automationstricker

Google Apps Script สำหรับติดตามหุ้น ส่งสรุปราคา/แนวรับ/แนวต้านเข้า LINE Messaging API และเพิ่ม checklist ก่อนตัดสินใจซื้อ 5 มิติ:

1. ธุรกิจ: บริษัทโตจริงไหม
2. การเงิน: กำไร/หนี้แข็งแรงไหม
3. ราคา: ซื้อแพงไปไหม
4. เทรนด์: ยังอยู่ขาขึ้นไหม
5. ความเสี่ยง: ถ้าลง 20% รับได้ไหม

## วิธีใช้งาน

1. คัดลอก `Code.gs` ไปไว้ใน Google Apps Script project
2. แก้ค่า `LINE_CHANNEL_ACCESS_TOKEN` และ `LINE_TARGET_ID`
3. รัน `setupAutomatedTrigger()` เพื่อเปิด trigger รายชั่วโมง
4. ใช้ `runMockTest()` เพื่อตรวจรูปแบบข้อความทดสอบ

> หมายเหตุ: ข้อมูลราคาและ fundamental ดึงจาก Yahoo Finance endpoint แบบไม่เป็นทางการ จึงควรใช้เป็นตัวช่วยคัดกรอง ไม่ใช่คำแนะนำการลงทุนโดยตรง
