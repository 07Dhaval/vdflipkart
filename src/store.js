import { useEffect, useState } from 'react';
export const money = n => new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR',maximumFractionDigits:0}).format(Number(n) || 0);
export const discount = p => p.originalPrice > p.price ? Math.round((1-p.price/p.originalPrice)*100) : 0;
export function usePersist(key, initial) {
  const [value,setValue] = useState(()=>{ try {const stored = localStorage.getItem(key); return stored ? JSON.parse(stored) : initial;} catch {return initial;} });
  useEffect(()=> {try {localStorage.setItem(key,JSON.stringify(value));} catch(e) {console.warn('Could not persist store data',e);}},[key,value]);
  return [value,setValue];
}
export const safeImage = s => typeof s==='string' && (/^(https?:\/\/|\/images\/|\/category-icons\/|data:image\/(png|jpeg|webp|gif);base64,)/i.test(s)) ? s : '';
export const readUpload = file => new Promise((resolve,reject)=>{
  if(!file || !['image/jpeg','image/png','image/webp','image/gif'].includes(file.type)) return reject(new Error('Choose a JPG, PNG, WebP or GIF image.'));
  if(file.size > 1024*1024) return reject(new Error('Keep each uploaded image under 1 MB for local storage.'));
  const reader = new FileReader(); reader.onerror = ()=>reject(new Error('Image could not be read.')); reader.onload = ()=>resolve(reader.result); reader.readAsDataURL(file);
});
export function normalizeProducts(input){
  if(!Array.isArray(input) || input.length>200) throw Error('Catalog must contain up to 200 products.');
  const ids=new Set();
  return input.map(p=>{
    if(!p || typeof p.id!=='string' || !/^[a-z0-9-]+$/.test(p.id) || ids.has(p.id) || typeof p.title!=='string' || !p.title.trim() || !Number.isFinite(+p.price) || +p.price<0 || !Number.isFinite(+p.originalPrice) || +p.originalPrice<0) throw Error('Each product needs a unique lowercase ID, title and valid prices.');
    ids.add(p.id);
    return {...p,title:p.title.trim(),category:String(p.category||'Home'),price:+p.price,originalPrice:+p.originalPrice,stock:Math.max(0,Math.floor(+p.stock||0)),image:safeImage(p.image),image2:safeImage(p.image2),image3:safeImage(p.image3),image4:safeImage(p.image4),image5:safeImage(p.image5),description:String(p.description||''),specs:p.specs&&typeof p.specs==='object'&&!Array.isArray(p.specs)?Object.fromEntries(Object.entries(p.specs).map(([k,v])=>[k,String(v)])):{} };
  });
}
