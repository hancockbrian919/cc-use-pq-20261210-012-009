import { brotliCompressSync } from 'node:zlib';
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rollup } from 'rollup';

async function render(output, format, template) {
  await mkdir(output,{ recursive:true });
  const graph = await rollup({ input:'portal/main.js' });
  try {
    const { output:files } = await graph.write({ dir:output, format:'es',
      entryFileNames:'chunks/visit-[hash].js', chunkFileNames:'chunks/[name]-[hash].js',
      inlineDynamicImports:format === 'single' });
    const chunks = files.filter(row => row.type === 'chunk').map(row => ({
      file:'/' + row.fileName, entry:row.isEntry,
      modules:Object.entries(row.modules).filter(([,info]) => info.renderedLength)
        .map(([filename]) => relative(process.cwd(),filename)).sort(),
      static:row.imports.map(item => '/' + item),
      lazy:row.dynamicImports.map(item => '/' + item),
      bytes:Buffer.byteLength(row.code), brotli:brotliCompressSync(row.code).length,
    }));
    const entry = chunks.find(row => row.entry).file;
    const result = { format,entry,chunks };
    await Promise.all([
      writeFile(join(output,'index.html'),template.replace('__ENTRY__',entry)),
      writeFile(join(output,'manifest.json'),JSON.stringify(result,null,2) + '\n'),
      copyFile('portal/field.css',join(output,'field.css')),
    ]);
    return result;
  } finally { await graph.close(); }
}
export async function build(path = 'dist') {
  const template = await readFile('portal/index.html','utf8');
  return {
    split:await render(join(path,'split'),'split',template),
    single:await render(join(path,'single'),'single',template),
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log(JSON.stringify(await build(),null,2));
}
