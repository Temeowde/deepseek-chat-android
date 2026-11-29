from docx import Document
doc = Document()
doc.add_paragraph("VR DOCX 本地解析测试内容")
doc.add_paragraph("这是第二段，用于确认 mammoth 解析出的文本。")
doc.save(r"C:\Users\zzzy\Desktop\1121\ds-merged\tools\dev\verify-upload\fixtures\vr-note.docx")
