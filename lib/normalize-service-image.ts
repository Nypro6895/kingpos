import "server-only";
import sharp from "sharp";
export async function normalizeServiceImage(bytes: Uint8Array) {
 if(!bytes.length || bytes.length>10*1024*1024)throw new Error("Choose an image under 10 MB.");
 const source=sharp(bytes,{limitInputPixels:40000000,failOn:"error"});const metadata=await source.metadata();
 if(!["jpeg","png","webp","gif"].includes(metadata.format??""))throw new Error("Choose a JPG, PNG, WebP or GIF image.");
 for(const size of [480,384,320,256])for(const quality of [72,60,48,36]){
  const data=await source.clone().rotate().resize(size,size,{fit:"cover",position:"centre"}).webp({quality,effort:4}).toBuffer();
  if(data.length<=60*1024)return data;
 }
 throw new Error("Could not compress this photo. Choose another image.");
}
