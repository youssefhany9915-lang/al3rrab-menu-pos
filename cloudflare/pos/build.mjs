import {execSync} from "node:child_process";import fs from "node:fs";
fs.rmSync("public",{recursive:true,force:true});fs.mkdirSync("public",{recursive:true});
await Bun.build({entrypoints:["client/src/main.tsx"],outdir:"public",minify:true,target:"browser",define:{"process.env.NODE_ENV":'"production"'}});
execSync("npx @tailwindcss/cli -i client/src/theme.css -o public/main.css --minify",{stdio:"inherit"});
fs.writeFileSync("public/index.html",`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>كاشير العرّاب</title><link rel="stylesheet" href="/main.css"><link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700;800;900&display=swap" rel="stylesheet"></head><body><div data-generated-space-root=""></div><script type="module" src="/main.js"></script></body></html>`);
