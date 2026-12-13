// Node di APK tidak punya data Unicode (ICU), jadi \p{..} diubah jadi daftar karakter biasa saat build
const fs = require('fs'), path = require('path');
const babel = require('@babel/core');
const plugin = require.resolve('@babel/plugin-transform-unicode-property-regex');
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f);
    else if (/\.c?js$/.test(e.name)) {
      const src = fs.readFileSync(f, 'utf8');
      if (!/\\[pP]\{/.test(src)) continue;
      const out = babel.transformSync(src, { babelrc: false, configFile: false, sourceType: 'unambiguous', retainLines: true, plugins: [plugin] });
      fs.writeFileSync(f, out.code);
      console.log('diperbaiki:', f);
    }
  }
}
walk(process.argv[2]);
