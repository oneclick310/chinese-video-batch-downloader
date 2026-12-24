# Chinese Video Batch Downloader (PWA សម្រាប់ iPhone)

កម្មវិធី **Progressive Web App (PWA)** ឥតគិតថ្លៃ និងងាយប្រើលើ **iPhone (iOS 26)** សម្រាប់ទាញយកវីដេអូជាជួរ (Batch Download) ពីប្រភពដែលមានការអនុញ្ញាត រួមមាន **Bilibili, Douyin, Xiaohongshu, Kuaishou** និង **Direct Video URLs (`.mp4`, `.mov`, `.webm`, `.m3u8`)**។

---

## មុខងារសំខាន់ៗ

* **សម្អាតតំណភ្ជាប់ដោយស្វ័យប្រវត្តិ (Smart URL Extractor):** អាច Copy សារចែករំលែកដែលមានអក្សរចិនលាយឡំពី Douyin ឬ Xiaohongshu មកបិទភ្ជាប់ផ្ទាល់ កម្មវិធីនឹងទាញយកតែតំណភ្ជាប់ស្អាតៗ។
* **វិភាគ និងជ្រើសរើសគុណភាព:** មើលរូបភាពគម្រប (Thumbnail), ចំណងជើង និងជ្រើសគុណភាព (`Best MP4`, `1080p`, `720p`, `480p`, ឬ `Audio M4A`)។
* **ប្រព័ន្ធទាញយកជាជួរ (Batch Queue):** ទាញយករហូតដល់ ១០ វីដេអូក្នុងមួយជុំ មានរបារភាគរយ, ប៊ូតុងសាកល្បងម្តងទៀត (Retry) និងបោះបង់ (Cancel)។
* **វិធីរក្សាទុកងាយស្រួលលើ iPhone:**
  * **ទាញយកទាំងអស់ជា ZIP** ដើម្បីរក្សាទុកចូលកម្មវិធី **Files** ដោយចុចតែម្តង។
  * **រក្សាទុកទៅ Photos** តាមរយៈ iOS Share Sheet លើវីដេអូនីមួយៗ។
* **គាំទ្រភាសាខ្មែរ / អង់គ្លេស** និង **Light / Dark Mode**។
* **សុវត្ថិភាព និងលុបឯកសារស្វ័យប្រវត្តិ:** ការពារ SSRF និងលុបឯកសារបណ្តោះអាសន្នលើម៉ាស៊ីនមេក្រោយ ៣០ នាទី។

---

## របៀបដំឡើងជា App លើ iPhone (Add to Home Screen)

1. បើកតំណភ្ជាប់កម្មវិធីក្នុង **Safari** លើ iPhone។
2. ចុចប៊ូតុង **Share** (រូបប្រអប់មានព្រួញឡើងលើ) នៅខាងក្រោមអេក្រង់។
3. អូសចុះក្រោម រួចចុច **Add to Home Screen (បន្ថែមទៅអេក្រង់ដើម)** → ចុច **Add**។

---

## របៀបដាក់ឱ្យដំណើរការលើ Cloud ឥតគិតថ្លៃ (មិនចាំបាច់មានកុំព្យូទ័រ)

គម្រោងនេះមាន `Dockerfile` តែមួយដែលវេចខ្ចប់ទាំង **Frontend (React PWA) + Backend (FastAPI) + FFmpeg + yt-dlp** រួចជាស្រេច។ អ្នកអាចដាក់ដំណើរការដោយឥតគិតថ្លៃលើ៖

* **Google Cloud Run (Free Tier / Starter Tier)**
* **Render (Free Web Service - Docker)**
* **Hugging Face Spaces (Docker SDK - Free CPU Basic)**

### សម្រាប់អ្នកអភិវឌ្ឍន៍ (Local Development)

```bash
# 1. ដំណើរការ Backend
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# 2. ដំណើរការ Frontend (ក្នុង Terminal មួយទៀត)
cd frontend
npm install
npm run dev
```

---

## គោលការណ៍ប្រើប្រាស់

កម្មវិធីនេះបង្កើតឡើងសម្រាប់ទាញយកតែវីដេអូសាធារណៈ វីដេអូផ្ទាល់ខ្លួន ឬវីដេអូដែលអ្នកមានការអនុញ្ញាតត្រឹមត្រូវប៉ុណ្ណោះ។ សូមគោរពកម្មសិទ្ធិបញ្ញា និងលក្ខខណ្ឌរបស់វេទិកាដើមជានិច្ច។
