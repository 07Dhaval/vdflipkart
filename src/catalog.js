import referenceCsv from './reference.csv?raw';

export const defaultStore = {
  name: 'Flipkart',
  tagline: 'Explore Plus',
  heroTitle: 'The Big Billion Days',
  heroSubtitle: 'Sale is Live',
  heroEyebrow: 'The Big Billion Days',
  logo: '',
  banner: '',
  slide2Title: '',
  slide2Subtitle: '',
  slide2Eyebrow: '',
  slide2Image: '',
  slide3Title: '',
  slide3Subtitle: '',
  slide3Eyebrow: '',
  slide3Image: '',
  offerEnds: '',
  currency: 'INR',
};

export const categories = ['Categories', 'Offer Zone', 'Mobiles', 'Fashion', 'Electronics', 'Appliances', 'Home', 'Personal Care', 'Toys & Baby', 'Furniture', 'Flights & Hotel', 'Sports', 'Nutrition & more', 'Insurance', 'Gift Cards'];

function parseCsv(text) {
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"' && quoted && text[i + 1] === '"') {
      value += '"';
      i++;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === ',' && !quoted) {
      row.push(value);
      value = '';
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[i + 1] === '\n') i++;
      row.push(value);
      if (row.some(part => part.trim())) rows.push(row);
      row = [];
      value = '';
    } else {
      value += char;
    }
  }
  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSpecs(features) {
  const specs = {};
  const rows = String(features || '').match(/<tr[\s\S]*?<\/tr>/gi) || [];
  rows.forEach(rowHtml => {
    const cells = rowHtml.match(/<td[\s\S]*?<\/td>/gi) || [];
    if (cells.length >= 2) {
      const key = stripHtml(cells[0]);
      const value = stripHtml(cells[1]);
      if (key && value) specs[key] = value;
    }
  });
  return specs;
}

function extractDescription(features) {
  const items = String(features || '').match(/<li[\s\S]*?<\/li>/gi) || [];
  const text = items.map(item => stripHtml(item)).filter(Boolean);
  return text.join(' ');
}

function categoryFor(title) {
  const text = title.toLowerCase();
  if (/air cooler|fan|air conditioner|ac\b/.test(text)) return 'Cooling';
  if (/microwave|air fryer|hob|stove|cooker|cookware|grill|kettle|juicer|blender|mixer|food processor/.test(text)) return 'Appliances';
  if (/watch|earbuds|speaker|headphone/.test(text)) return 'Audio';
  if (/dinner|bowl|casserole|tableware|kitchen|wheat straw/.test(text)) return 'Dining';
  if (/tv|television/.test(text)) return 'Appliances';
  return 'Home';
}

const csvRows = parseCsv(referenceCsv);
const headers = csvRows[0] || [];

export const defaultProducts = csvRows.slice(1).map(row => {
  const record = Object.fromEntries(headers.map((header, index) => [header.trim(), row[index] || '']));
  const imageFields = ['img1', 'img2', 'img3', 'img4', 'img5'].map(key => record[key]?.trim()).filter(Boolean);
  const sellingPrice = Number(record.selling_price) || 0;
  const originalPrice = Number(record.mrp) || sellingPrice;

  return {
    id: record.id,
    title: record.name,
    category: categoryFor(record.name),
    price: sellingPrice,
    originalPrice,
    image: imageFields[0] || '',
    image2: imageFields[1] || '',
    image3: imageFields[2] || '',
    image4: imageFields[3] || '',
    image5: imageFields[4] || '',
    description: extractDescription(record.features),
    specs: extractSpecs(record.features),
    stock: 30,
  };
});
