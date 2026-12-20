import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
const cssResult = await build({
  stdin: { contents: [
    '@import "@bryntum/calendar-community/calendar.css";',
    '@import "@bryntum/calendar-community/svalbard-light.css";',
    '@import "@bryntum/core-community/fontawesome/css/fontawesome.css";',
    '@import "@bryntum/core-community/fontawesome/css/solid.css";',
    '@import "./src/client/calendar/style.css";',
  ].join('\n'), loader:'css', resolveDir:process.cwd() },
  bundle:true, platform:'browser', write:false,
  loader:{'.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl','.svg':'dataurl','.png':'dataurl','.gif':'dataurl'},
  minify:true, legalComments:'eof',
})
const css=cssResult.outputFiles[0].text
const browserBuild = {
  bundle:true, platform:'browser', format:'cjs', target:'es2022', jsx:'automatic',
  external:['react','react/jsx-runtime','react-dom'], minify:true, legalComments:'eof',
}
// 独立编译 Bryntum。DSH 在同一页面替换插件时，复用同一个库实例和类定义。
const vendorModuleId = `${pkg.name}/bryntum-runtime`
const vendor = (await build({
  ...browserBuild, entryPoints:['src/client/calendar/bryntum.ts'], write:false,
})).outputFiles[0].text
const vendorFingerprint = createHash('sha256').update(vendor).digest('hex')
const vendorLoader = `
  const vendorKey = Symbol.for(${JSON.stringify(vendorModuleId)});
  function getBryntum() {
    const cached = globalThis[vendorKey];
    if (cached) {
      if (cached.fingerprint !== ${JSON.stringify(vendorFingerprint)}) {
        throw new Error('DSH 365 的 Bryntum 依赖已更新，请重新加载页面。');
      }
      return cached.exports;
    }
    const vendorExports = ((require) => {
      const module = { exports: {} }; const exports = module.exports;
      ${vendor}
      return module.exports;
    })(hostRequire);
    globalThis[vendorKey] = { fingerprint: ${JSON.stringify(vendorFingerprint)}, exports: vendorExports };
    return vendorExports;
  }
  const require = (id) => id === ${JSON.stringify(vendorModuleId)} ? getBryntum() : hostRequire(id);
`
await build({
  ...browserBuild, entryPoints:['src/client/index.tsx'], outfile:'dist/client.bundle.js',
  plugins:[
    {name:'bryntum-runtime',setup(b){b.onResolve({filter:/^\.\/bryntum\.js$/},()=>({path:vendorModuleId,external:true}))}},
    {name:'inline-styles',setup(b){b.onResolve({filter:/bundled\.css$/},()=>({path:'bundle',namespace:'styles'}));b.onLoad({filter:/.*/,namespace:'styles'},()=>({contents:css,loader:'text'}))}},
  ],
  banner:{js:`window.__ModuleLoader__.load({id:${JSON.stringify(pkg.name)},factory:(hostRequire)=>{ const module={exports:{}};const exports=module.exports; try {${vendorLoader}`},
  footer:{js:'return module.exports;} catch(error) { console.error("[dsh-365] client import failed", error); throw error; } }});'},
})
await mkdir('dist',{recursive:true})
const names=await (await import('node:fs/promises')).readdir('node_modules/@bryntum')
const entries=await Promise.all(names.map(async name=>{
  const text=await readFile('node_modules/@bryntum/'+name+'/LICENSE','utf8')
  const notices=await readFile('node_modules/@bryntum/'+name+'/licenses.md','utf8').catch(()=>'')
  return '@bryntum/'+name+'\n'+text+'\n'+notices
}))
await writeFile('dist/THIRD-PARTY-LICENSES.txt',entries.join('\n\n'))
