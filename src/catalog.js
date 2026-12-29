import referenceCsv from './reference.csv?raw';
import { parseCatalog } from './catalog-parser.js';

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

export const defaultProducts = parseCatalog(referenceCsv);
