import { useEffect, useMemo, useRef, useState } from 'react';
import { Routes, Route, Link, useNavigate, useLocation, useParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ShoppingBag, Search, Package, ChefHat, CookingPot, Wind, Headphones, Watch, Utensils, House, Settings, X, Plus, Minus, ChevronLeft, ChevronRight, Clock3, ImageOff, CheckCircle2, Trash2, Truck, ShieldCheck, Pencil, Download, Upload, RotateCcw } from 'lucide-react';
import { defaultStore, defaultProducts, categories } from './catalog';
import { money, discount, safeImage, usePersist, readUpload, normalizeProducts } from './store';
import Admin from './Admin.jsx';
const categoryIcons = [ChefHat, CookingPot, Package, Wind, Headphones, Watch, Utensils, House];
const itemsPerPage = 10;

function Img({src,alt,className='',...props}){
  const [failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[src]);
  return safeImage(src)&&!failed ? <img {...props} className={className} src={src} alt={alt} onError={()=>setFailed(true)}/> : <div className={`image-fallback ${className}`} role="img" aria-label={`${alt} — image unavailable`}><ImageOff size={32} strokeWidth={1.5}/></div>;
}
function Price({product}){ const off=discount(product);return <div className="price-row"><strong>{money(product.price)}</strong>{off>0&&<><del>{money(product.originalPrice)}</del><span className="discount">{off}% off</span></>}</div> }
const productReviewsKey=id=>`vd-market.product-reviews.v1.${id}`;
const isProductReview=review=>review&&typeof review.text==='string'&&Number.isInteger(Number(review.rating))&&Number(review.rating)>=1&&Number(review.rating)<=5;
const validProductReviews=reviews=>Array.isArray(reviews)?reviews.filter(isProductReview):[];
function readProductReviews(id){
  try{
    const stored=JSON.parse(localStorage.getItem(productReviewsKey(id))||'[]');
    return validProductReviews(stored);
  }catch{return []}
}
function ProductRatingBadge({productId}){
  const [reviews,setReviews]=useState(()=>readProductReviews(productId));
  useEffect(()=>{
    const sync=event=>{if(event.detail?.productId===productId)setReviews(validProductReviews(event.detail.reviews))};
    window.addEventListener('vd-market:reviews-updated',sync);
    return()=>window.removeEventListener('vd-market:reviews-updated',sync);
  },[productId]);
  if(!reviews.length)return <span className="fk-rating-empty">No ratings yet</span>;
  const average=reviews.reduce((sum,review)=>sum+Number(review.rating),0)/reviews.length;
  return <><b>{average.toFixed(1)} ★</b><span>{reviews.length} {reviews.length===1?'Rating':'Ratings'}</span></>;
}
function ProductReviews({product}){
  return <ProductReviewsForItem key={product.id} product={product}/>;
}
function ProductReviewsForItem({product}){
  const [savedReviews,setReviews]=usePersist(productReviewsKey(product.id),[]);
  const reviews=validProductReviews(savedReviews);
  const [rating,setRating]=useState('5');
  const [reviewer,setReviewer]=useState('');
  const [reviewText,setReviewText]=useState('');
  const [error,setError]=useState('');
  const reviewCount=reviews.length;
  const average=reviewCount?reviews.reduce((sum,review)=>sum+Number(review.rating),0)/reviewCount:0;
  const ratingCounts=[5,4,3,2,1].map(value=>({value,count:reviews.filter(review=>Number(review.rating)===value).length}));
  function submitReview(event){
    event.preventDefault();
    const text=reviewText.trim();
    if(!text){setError('Write a few words before submitting your review.');return}
    const nextReviews=[{
      id:`${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name:reviewer.trim()||'Customer',
      rating:Number(rating),
      text,
      createdAt:new Date().toISOString(),
    },...reviews];
    setReviews(nextReviews);
    window.dispatchEvent(new CustomEvent('vd-market:reviews-updated',{detail:{productId:product.id,reviews:nextReviews}}));
    setReviewer('');
    setReviewText('');
    setRating('5');
    setError('');
  }
  return <section className="fk-reviews" id="ratings-reviews">
    <header><h2>Ratings &amp; Reviews</h2><p>Ratings are based on reviews submitted in this browser. Purchases are not verified.</p></header>
    <div className="fk-review-overview">
      <div className="fk-review-average"><strong>{reviewCount?average.toFixed(1):'—'}</strong><span>★</span><small>{reviewCount} {reviewCount===1?'Rating':'Ratings'} &amp; Reviews</small></div>
      <div className="fk-rating-breakdown">{ratingCounts.map(({value,count})=><div key={value}><span>{value} ★</span><span className="fk-rating-track"><i style={{width:reviewCount?`${count/reviewCount*100}%`:'0%'}}/></span><small>{count}</small></div>)}</div>
      <form className="fk-review-form" onSubmit={submitReview}>
        <h3>Write a review</h3>
        <label>Your rating<select value={rating} onChange={event=>setRating(event.target.value)}>{[5,4,3,2,1].map(value=><option key={value} value={value}>{value} star{value===1?'':'s'}</option>)}</select></label>
        <label>Name (optional)<input value={reviewer} maxLength={60} onChange={event=>setReviewer(event.target.value)}/></label>
        <label>Your review<textarea value={reviewText} maxLength={1000} rows={4} required onChange={event=>setReviewText(event.target.value)}/></label>
        {error&&<p className="fk-review-error" role="alert">{error}</p>}
        <button type="submit">Submit review</button>
      </form>
    </div>
    <div className="fk-review-list">
      {!reviewCount?<p className="fk-review-empty">No customer reviews yet. Be the first to share your feedback.</p>:reviews.map((review,index)=>{
        const date=review.createdAt?new Date(review.createdAt):null;
        const dateLabel=date&&!Number.isNaN(date.getTime())?date.toLocaleDateString():'';
        const headline={5:'Excellent',4:'Very Good',3:'Good',2:'Could be better',1:'Needs improvement'}[Number(review.rating)];
        return <article className="fk-review-card" key={review.id||`${product.id}-${index}`}>
          <div className="fk-review-card-heading"><span>{Number(review.rating)} ★</span><strong>{headline}</strong></div>
          <p>{review.text}</p>
          <div className="fk-review-meta"><strong>{review.name||'Customer'}</strong>{dateLabel&&<span>{dateLabel}</span>}</div>
        </article>
      })}
    </div>
  </section>
}
function Header({count,detail=false}){
  return <header className="fk-header">
    <div className="fk-header-top">
      {detail?<Link className="fk-menu fk-back" to="/" aria-label="Back"><ArrowLeft size={23}/></Link>:<button className="fk-menu" type="button" aria-label="Menu"><span/><span/><span/></button>}
      <Link className="fk-logo" to="/" aria-label="Flipkart home">
        <strong>Flipkart</strong><em>Lite</em><small>Explore <b>Plus</b><i>◆</i></small>
      </Link>
      <div className="fk-header-actions">
        <button type="button" className="fk-plus" aria-label="Explore Plus">＋</button>
        <Link to="/cart" className="fk-cart" aria-label={`Cart ${count} items`}><ShoppingBag size={25}/>{count>0&&<b>{count}</b>}</Link>
      </div>
    </div>
    <label className="fk-search"><Search size={17}/><input aria-label="Search for products" placeholder="Search for Products, Brands and More"/></label>
  </header>;
}
function useDealsCountdown(durationMinutes=30,storageKey='flipkart-deals.deadline') {
  const duration = durationMinutes * 60 * 1000;
  const getRemaining = deadline => Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  const [seconds,setSeconds]=useState(()=>{
    const saved=Number(localStorage.getItem(storageKey));
    const now=Date.now();
    const deadline=Number.isFinite(saved)&&saved>now ? saved : now+duration;
    if (!Number.isFinite(saved) || saved<=now) localStorage.setItem(storageKey,String(deadline));
    return getRemaining(deadline);
  });
  useEffect(()=>{
    const tick=()=>{
      let deadline=Number(localStorage.getItem(storageKey));
      const now=Date.now();
      if(!Number.isFinite(deadline)||deadline<=now){
        deadline=now+duration;
        localStorage.setItem(storageKey,String(deadline));
      }
      setSeconds(getRemaining(deadline));
    };
    tick();
    const interval=setInterval(tick,1000);
    const sync=event=>{
      if(event.key===storageKey) tick();
    };
    window.addEventListener('storage',sync);
    return()=>{
      clearInterval(interval);
      window.removeEventListener('storage',sync);
    };
  },[]);
  return {
    minutes:Math.floor(seconds/60),
    seconds:String(seconds%60).padStart(2,'0'),
  };
}
const flipCategories = [
  ['Categories','grid'],['Offer Zone','offer'],['Mobiles','mobile'],['Fashion','fashion'],
  ['Electronics','electronics'],['Appliances','appliances'],['Home','home'],['Personal Care','personal'],
  ['Toys & Baby','toys'],['Furniture','furniture'],['Flights & Hotel','travel'],['Sports','sports'],
  ['Nutrition & more','nutrition'],['Insurance','insurance'],['Gift Cards','gift']
];
function ProductCard({product}){const off=discount(product);return <Link to={`/product-details/${product.id}`} className="fk-product-card"><div className="fk-product-image"><Img src={product.image} alt={product.title}/></div><div className="fk-product-info"><h3>{product.title}</h3><div className="fk-off"><span>{off}% Off</span><del>{money(product.originalPrice)}</del></div><div className="fk-price"><strong>{money(product.price)}</strong><span className="fk-assured">◆</span></div><div className="fk-rating"><ProductRatingBadge productId={product.id}/></div><small>Free delivery in Two Days</small></div></Link>}
function HeroCarousel({store,products}){
  const [active,setActive]=useState(0); const [hovered,setHovered]=useState(false); const [focused,setFocused]=useState(false);
  const [paused,setPaused]=useState(()=>window.matchMedia?.('(prefers-reduced-motion: reduce)').matches||false);
  const source=id=>products.find(p=>p.id===id)?.image;
  const slides=[
    {title:store.heroTitle,subtitle:store.heroSubtitle,eyebrow:store.heroEyebrow,banner:store.banner,images:[source('cookware'),source('electric-kettle')],label:'Home essentials'},
    {title:store.slide2Title,subtitle:store.slide2Subtitle,eyebrow:store.slide2Eyebrow,banner:store.slide2Image,images:[source('air-cooler'),source('ceiling-fan')],label:'Cooling and comfort'},
    {title:store.slide3Title,subtitle:store.slide3Subtitle,eyebrow:store.slide3Eyebrow,banner:store.slide3Image,images:[source('brass-dinner-set'),source('mixer-grinder')],label:'Kitchen and dining'},
  ];
  const step=delta=>setActive(i=>(i+delta+slides.length)%slides.length);
  useEffect(()=>{if(paused||hovered||focused)return;const t=setInterval(()=>setActive(i=>(i+1)%3),5000);return()=>clearInterval(t)},[paused,hovered,focused]);
  return <section className="hero-carousel" aria-label="Store collection slideshow" aria-roledescription="carousel" onMouseEnter={()=>setHovered(true)} onMouseLeave={()=>setHovered(false)} onFocusCapture={()=>setFocused(true)} onBlurCapture={e=>{if(!e.currentTarget.contains(e.relatedTarget))setFocused(false)}}>
    <div className="hero-viewport"><div className="hero-track" style={{transform:`translateX(-${active*100}%)`}}>
      {slides.map((slide,i)=><article key={i} className={`hero hero-slide hero-slide-${i+1}`} aria-hidden={active!==i} aria-label={slide.label}>
        <div className="hero-copy"><span className="hero-eyebrow">{slide.eyebrow}</span><h1>{slide.title}</h1><p>{slide.subtitle}</p><span className="hero-tag"><Package size={15}/> Sample collection</span></div>
        {slide.banner?<Img src={slide.banner} alt={slide.label} className="hero-custom"/>:<div className="hero-art">{slide.images.map((image,n)=><Img key={n} src={image||products[n]?.image} alt={slide.label+' product '+(n+1)}/>)}</div>}
      </article>)}
    </div></div>
    <div className="slide-controls">
      <button type="button" className="slide-btn" onClick={()=>step(-1)} aria-label="Previous slide"><ChevronLeft size={19}/></button>
      <div className="slide-dots" aria-label="Choose slideshow image">{slides.map((slide,i)=><button type="button" key={i} className={active===i?'active':''} onClick={()=>setActive(i)} aria-label={`Show slide ${i+1}: ${slide.label}`} aria-current={active===i?'true':undefined}/>)}</div>
      <button type="button" className="slide-btn" onClick={()=>step(1)} aria-label="Next slide"><ChevronRight size={19}/></button>
      <button type="button" className="slide-pause" onClick={()=>setPaused(p=>!p)} aria-label={paused?'Play slideshow':'Pause slideshow'}>{paused?'Play':'Pause'}</button>
    </div>
  </section>
}
function ProductGallery({product}){
  const photos=[product.image,product.image2,product.image3,product.image4,product.image5].filter(src=>safeImage(src));const [active,setActive]=useState(0);
  useEffect(()=>setActive(0),[product.id]);
  useEffect(()=>{
    if(photos.length<2)return;
    const interval=window.setInterval(()=>setActive(i=>(i+1)%photos.length),3000);
    return ()=>window.clearInterval(interval);
  },[product.id,photos.length]);
  return <div className="product-gallery"><div className="detail-photo"><Img src={photos[active]||photos[0]} alt={product.title}/>{photos.length>1&&<><button className="gallery-arrow gallery-prev" aria-label="Previous product photo" onClick={()=>setActive(i=>(i-1+photos.length)%photos.length)}><ChevronLeft/></button><button className="gallery-arrow gallery-next" aria-label="Next product photo" onClick={()=>setActive(i=>(i+1)%photos.length)}><ChevronRight/></button></>}</div>{photos.length>1&&<div className="gallery-thumbs">{photos.map((src,i)=><button key={i} aria-pressed={active===i} aria-label={`Show product photo ${i+1}`} onClick={()=>setActive(i)}><Img src={src} alt={`Product photo ${i+1}`}/></button>)}</div>}</div>
}
function HomePage({products}){
  const countdown=useDealsCountdown();
  return <main className="fk-home">
    <div className="fk-categories" aria-label="Categories">
      {flipCategories.map(([label,kind])=>{
        const imageMap={
          grid:'/category-icons/categories.webp',
          offer:'/category-icons/offer-zone.webp',
          mobile:'/category-icons/mobiles.webp',
          fashion:'/category-icons/fashion.webp',
          electronics:'/category-icons/electronics.webp',
          appliances:'/category-icons/appliances.webp',
          home:'/category-icons/home.webp',
          personal:'/category-icons/personal-care.webp',
          toys:'/category-icons/toys-baby.webp',
          furniture:'/category-icons/furniture.webp',
          travel:'/category-icons/flights-hotel.webp',
          sports:'/category-icons/sports.webp',
          nutrition:'/category-icons/nutrition-more.webp',
          insurance:'/category-icons/insurance.webp',
          gift:'/category-icons/gift-cards.webp'
        };
        const image=imageMap[kind];
        return <div className={`fk-category fk-category-${kind}`} key={label}>
        <span className="fk-category-icon"><Img src={image} alt={label} loading="lazy"/></span>
      </div>})}
    </div>
    <section className="fk-banner"><div className="fk-banner-stars"/><div className="fk-banner-copy"><span>THE BIG</span><strong>BILLION</strong><b>DAYS</b></div><h2>Sale is Live</h2><button type="button">Shop Now</button><div className="fk-banner-bank"><b>HDFC BANK</b><span>10% Instant Discount<br/><small>On Debit/Credit Cards &amp; EASYEMI</small></span></div></section>
    <section className="fk-deals"><header><strong>Deals of the Day</strong><span><Clock3 size={15}/> {String(countdown.minutes).padStart(2,'0')}:{countdown.seconds}</span><button type="button">SALE IS LIVE</button></header><div className="fk-deal-grid">{products.map(product=><ProductCard key={product.id} product={product}/>)}</div></section>
  </main>
}
function ProductPage({products,cart,onAdd}){
  const {id}=useParams(); const navigate=useNavigate(); const product=products.find(p=>p.id===id)||products[Math.max(0,Number(id)-1)]; const rail=useRef(null); const [railLeft,setRailLeft]=useState(0); const [railEnd,setRailEnd]=useState(false);
  const offerCountdown=useDealsCountdown(25,'flipkart-product-offer.deadline');
  const rec=useMemo(()=>product?[...products.filter(p=>p.id!==id&&p.category===product.category),...products.filter(p=>p.id!==id&&p.category!==product.category)].slice(0,10):[],[products,id,product]);
  useEffect(()=>{setRailLeft(0);setRailEnd(false);if(rail.current)rail.current.scrollLeft=0},[id]);
  if(!product)return <main className="container empty"><Package size={48}/><h1>Product unavailable</h1><Link className="primary" to="/">Back to shop</Link></main>;
  const qty=cart[id]||0, available=product.stock>qty;
  const productSpecs=Object.entries(product.specs||{}).filter(([key,value])=>key.length<=60&&String(value).length<=300);
  return <main className="fk-product-page">
    <section className="fk-product-hero"><div className="fk-stock">Only 27 Left in Stock</div><div className="fk-product-photo-wrap"><ProductGallery product={product}/></div></section>
    <section className="fk-product-summary"><h1>{product.title}</h1><div className="fk-detail-rating"><ProductRatingBadge productId={product.id}/><span className="fk-assured">◆</span></div><div className="fk-detail-price"><strong>{money(product.price)}</strong><del>{money(product.originalPrice)}</del><b>{discount(product)}% off</b></div></section>
    <div className="fk-trending">★ <span>25800 people ordered this recently</span></div><h4 className="fk-offer-count">Offer ends in <b>{offerCountdown.minutes}m {offerCountdown.seconds}s</b></h4>
    <div className="fk-delivery"><Truck size={27}/><div><strong>FREE Delivery|</strong> <span>Delivery by Wed, Dec 30</span><small>If ordered within <b>{offerCountdown.minutes}m {offerCountdown.seconds}s</b></small></div></div>
    <section className="fk-description"><div className="fk-about"><h2>About this item</h2><p>{product.title} is listed in the {product.category} category.</p>{productSpecs.length?<ul>{productSpecs.map(([key,value])=><li key={key}><strong>{key}:</strong> {value}</li>)}</ul>:<p>Product specifications have not been added yet.</p>}</div></section>
    <ProductReviews product={product}/>
    {rec.length>0&&<section className="fk-recommended"><header><h3>You may also like</h3><div><button disabled><ChevronLeft size={17}/></button><button><ChevronRight size={17}/></button></div></header><div className="fk-recommended-track">{rec.slice(0,8).map(p=><div className="fk-recommended-card" key={p.id}><Link to={`/product-details/${p.id}`}><Img src={p.image} alt={p.title}/><span>{p.title}</span></Link><div><strong>{money(p.price)}</strong><del>{money(p.originalPrice)}</del></div><button onClick={()=>onAdd(p.id)}>Add to Cart</button></div>)}</div></section>}
    <div className="fk-detail-actions"><button type="button" onClick={()=>onAdd(product.id)}>Add to Cart</button><button type="button" onClick={()=>{if(qty===0)onAdd(product.id);navigate('/checkout')}}>Buy Now</button></div>
  </main>
}
function CartPage({lines,subtotal,onQty,onRemove}){return <main className="container cart-page"><Link className="back-link" to="/"><ArrowLeft size={17}/> Continue shopping</Link><h1>Shopping cart</h1>{!lines.length?<div className="empty"><ShoppingBag size={52} strokeWidth={1.4}/><h2>Your cart is empty</h2><p>Add something you like to get started.</p><Link className="primary" to="/">Shop now <ArrowRight size={17}/></Link></div>:<div className="cart-layout"><div className="cart-lines">{lines.map(({product,qty})=><article className="cart-item" key={product.id}><Link to={`/products/${product.id}`}><Img src={product.image} alt={product.title} className="cart-img"/></Link><div className="cart-info"><Link to={`/products/${product.id}`}><h3>{product.title}</h3></Link><Price product={product}/><div className="cart-control"><div className="stepper"><button aria-label={`Decrease ${product.title} quantity`} disabled={qty<=1} onClick={()=>onQty(product.id,qty-1)}><Minus size={16}/></button><span>{qty}</span><button disabled={qty>=product.stock} aria-label={`Increase ${product.title} quantity`} onClick={()=>onQty(product.id,qty+1)}><Plus size={16}/></button></div><button className="remove" onClick={()=>onRemove(product.id)}><Trash2 size={15}/> Remove</button></div></div><strong className="line-total">{money(product.price*qty)}</strong></article>)}</div><aside className="summary"><h2>Order summary</h2><div><span>Items ({lines.reduce((n,l)=>n+l.qty,0)})</span><strong>{money(subtotal)}</strong></div><div><span>Delivery</span><span>Not configured</span></div><div className="total"><span>Subtotal</span><strong>{money(subtotal)}</strong></div><Link className="primary full" to="/checkout">Proceed to checkout <ArrowRight size={18}/></Link><small>No payment or real order will be processed.</small></aside></div>}</main>}
function CheckoutPage({lines,subtotal,onFinish}){const [done,setDone]=useState(false);return <main className="container checkout"><Link className="back-link" to="/cart"><ArrowLeft size={17}/> Back to cart</Link>{done?<div className="empty"><CheckCircle2 size={54}/><h1>Demo checkout complete</h1><p>No real order was placed and no personal or payment information was collected.</p><Link className="primary" to="/">Back to home</Link></div>:<><h1>Checkout preview</h1><div className="checkout-grid"><section className="panel"><h2>Delivery address</h2><div className="notice"><ShieldCheck size={22}/><p>This catalog is an editable demo. Address entry is disabled until a real, secure order backend is connected. Do not enter personal details.</p></div><div className="form-grid preview-form">{['Full name','Mobile number','Pincode','City','State','House / building','Road / area'].map(label=><label key={label}>{label}<input disabled placeholder="Not collected in demo"/></label>)}</div></section><aside className="summary"><h2>Your items</h2>{lines.map(({product,qty})=><div key={product.id}><span>{product.title} × {qty}</span><strong>{money(product.price*qty)}</strong></div>)}<div className="total"><span>Subtotal</span><strong>{money(subtotal)}</strong></div><button className="primary full" disabled={!lines.length} onClick={()=>{setDone(true);onFinish()}}>Finish demo checkout <ArrowRight size={18}/></button><small>Simulation only — no payment, no delivery.</small></aside></div></>}</main>}
function Footer({store}){return <footer className="footer"><div className="container footer-inner"><div><strong>{store.name}</strong><p>{store.tagline}</p></div><span>Customizable demo storefront</span><Link to="/admin"><Pencil size={15}/> Edit store</Link></div></footer>}
export default function App(){
  const [products,setProducts]=usePersist('vd-market.products.v5',defaultProducts); const [store,setStore]=usePersist('vd-market.store.v5',defaultStore); const [cart,setCart]=usePersist('vd-market.cart.v5',{}); const [toast,setToast]=useState(''); const location=useLocation();
  const lines=Object.entries(cart).map(([id,qty])=>({product:products.find(p=>p.id===id),qty})).filter(l=>l.product&&l.qty>0).map(l=>({...l,qty:Math.min(l.qty,l.product.stock)})).filter(l=>l.qty>0); const subtotal=lines.reduce((v,l)=>v+l.product.price*l.qty,0); const count=lines.reduce((v,l)=>v+l.qty,0);
  useEffect(()=>{window.scrollTo(0,0)},[location.pathname]); useEffect(()=>{document.title='Flipkart — Home & Everyday'},[store]); useEffect(()=>{if(!toast)return;const t=setTimeout(()=>setToast(''),2400);return()=>clearTimeout(t)},[toast]);
  function add(id){const p=products.find(x=>x.id===id);if(!p||p.stock<1)return;setCart(prev=>({...prev,[id]:Math.min(p.stock,(prev[id]||0)+1)}));setToast('Added to your cart');}
  function qty(id,n){const p=products.find(x=>x.id===id);if(p)setCart(prev=>({...prev,[id]:Math.max(1,Math.min(p.stock,n))}));}
  function remove(id){setCart(prev=>{const next={...prev};delete next[id];return next});setToast('Item removed');}
  return <div className={`app fk-app ${location.pathname === '/admin' ? 'admin-shell' : 'store-shell'} ${location.pathname.startsWith('/product-details/')?'detail-shell':''}`}>
    {location.pathname !== '/admin' && <Header count={count} detail={location.pathname.startsWith('/product-details/')||location.pathname.startsWith('/products/')}/>}
    <Routes>
      <Route path="/" element={<HomePage store={store} products={products}/>}/>
      <Route path="/product-details/:id" element={<ProductPage products={products} cart={cart} onAdd={add}/>}/>
      <Route path="/products/:id" element={<ProductPage products={products} cart={cart} onAdd={add}/>}/>
      <Route path="/cart" element={<CartPage lines={lines} subtotal={subtotal} onQty={qty} onRemove={remove}/>}/>
      <Route path="/checkout" element={<CheckoutPage lines={lines} subtotal={subtotal} onFinish={()=>setCart({})}/>}/>
      <Route path="/admin" element={<Admin products={products} store={store} setProducts={setProducts} setStore={setStore}/>}/>
      <Route path="*" element={<main className="container empty"><h1>Page not found</h1><Link className="primary" to="/">Return to home</Link></main>}/>
    </Routes>
    {location.pathname === '/' && <Footer store={store}/>}
    {toast&&<div className="toast" role="status"><CheckCircle2 size={19}/>{toast}<button aria-label="Dismiss notification" onClick={()=>setToast('')}><X size={17}/></button></div>}
  </div>
}
