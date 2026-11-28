const chromium=require('@sparticuz/chromium'); const puppeteer=require('puppeteer-core');
exports.launch=async()=>{ const exe=await chromium.executablePath(); return puppeteer.launch({executablePath:exe,args:[...chromium.args,'--no-sandbox'],headless:'shell'}); };
