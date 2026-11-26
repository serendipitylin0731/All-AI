import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const svg=await readFile('web/icon.svg','utf8');
const browser=await chromium.launch({headless:true});
try{const page=await browser.newPage();for(const size of [192,512]){await page.setViewportSize({width:size,height:size});await page.setContent(`<style>*{margin:0}svg{width:100vw;height:100vh}</style>${svg}`);await page.screenshot({path:`web/icon-${size}.png`,omitBackground:true});}}finally{await browser.close();}
