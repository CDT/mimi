import {mkdirSync,readFileSync,writeFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';
const character=process.argv[2] ?? 'gemini';
const artworks={
  gemini:{file:'zipzippipe-pixiv-148186519-p04.jpg',total:9087735,hash:'1353cf80c62b1841f0b59671a693aef945a297c586c9ad32f1a36efc5e3e15ab'},
  claude:{file:'zipzippipe-pixiv-148186519-p02.jpg',total:10689595,hash:'6fb3d6568ccd23cea1437226947276ab052bcdd47d6b7d55d8b5ca148c779782'}
};
const artwork=artworks[character];
if(!artwork)throw new Error('Choose gemini or claude');
const url=`https://fastly.jsdelivr.net/gh/shuaizenge/ai-girls@main/characters/${character}/adult/${artwork.file}`;
const total=artwork.total, chunk=131072, directory=`references/${character}-artwork-chunks`;
mkdirSync(directory,{recursive:true});
let cursor=0, done=0; const failed=[]; const count=Math.ceil(total/chunk);
async function worker() {
  while(cursor<count) {
    const i=cursor++, start=i*chunk, end=Math.min(total,start+chunk)-1;
    const path=`${directory}/${i}.bin`, header=`${directory}/${i}.headers`;
    if(existsSync(path)&&readFileSync(path).length===end-start+1&&existsSync(header)&&readFileSync(header,'utf8').toLowerCase().includes(`content-range: bytes ${start}-${end}/`)) {done++;continue;}
    for(let attempt=0;attempt<5;attempt++) {
      try {
        await new Promise((resolve,reject)=>{
          const child=spawn('curl.exe',['-4','-sS','-L','--fail','--resolve',`fastly.jsdelivr.net:443:${['151.101.129.229','151.101.65.229','151.101.1.229'][attempt%3]}`,'--connect-timeout','8','--max-time','35','--max-filesize',String(end-start+1),'--range',`${start}-${end}`,'-D',header,url,'-o',path],{windowsHide:true});
          let error=''; child.stderr.on('data',data=>{error+=data;});
          child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(error.trim())));
        });
        if(readFileSync(path).length!==end-start+1||!readFileSync(header,'utf8').toLowerCase().includes(`content-range: bytes ${start}-${end}/`)) throw new Error('Invalid segment');
        done++; if(done%10===0||done===count)console.log(`Artwork ${done}/${count}`);break;
      }catch(error){if(attempt===4){failed.push(i);console.log(`Segment ${i} deferred: ${error.message}`);}}
    }
  }
}
await Promise.all(Array.from({length:6},worker));
if(failed.length)throw new Error(`Incomplete artwork segments: ${failed.join(', ')}. Rerun to resume.`);
const image=Buffer.concat(Array.from({length:count},(_,i)=>readFileSync(`${directory}/${i}.bin`)));
const hash=createHash('sha256').update(image).digest('hex');
if(hash!==artwork.hash)throw new Error('Artwork hash mismatch');
writeFileSync(`public/${character}-original.jpg`,image);console.log(`Original artwork verified: ${image.length} bytes`);
