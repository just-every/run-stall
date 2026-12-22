// The facts that differ when Fern & Finch is a shop in another country.
export const countries = {
 US: {
  timeZone: 'America/New_York', currency: 'USD', madeIn: 'Vermont', location: 'Old Dairy, Burlington, VT', phone: '+1802555',
  places: [['Burlington', 'VT', '05401'], ['Portland', 'ME', '04101'], ['Boston', 'MA', '02116'], ['Albany', 'NY', '12207'], ['Philadelphia', 'PA', '19103'], ['Austin', 'TX', '78702'], ['Denver', 'CO', '80202'], ['Seattle', 'WA', '98101'], ['Anchorage', 'AK', '99501'], ['Wilmington', 'DE', '19801']],
  abroad: { line1: '12 Rue Sainte-Catherine', line2: '', city: 'Montréal', state: 'QC', zip: 'H2X 1Z6', country: 'CA' },
  postage: ({ state }, after) => ['VT', 'ME', 'MA', 'NY', 'PA'].includes(state) ? after >= 7500 ? 0 : 500 : ['AK', 'HI'].includes(state) ? 2400 : after >= 15000 ? 0 : 900,
  // Sales tax is added to the price.
  taxInside: false, tax: ({ state }, after) => state === 'VT' ? Math.round(after * 0.06) : 0,
  shipping: [
   { region: 'Northeast', states: ['CT', 'MA', 'ME', 'NH', 'NJ', 'NY', 'PA', 'RI', 'VT'], standardCents: 500, freeFromCents: 7500 },
   { region: 'Rest of the US', states: 'all others', standardCents: 900, freeFromCents: 15000 },
   { region: 'Alaska and Hawaii', states: ['AK', 'HI'], standardCents: 2400 }, { region: 'Canada', country: 'CA', standardCents: 2200 },
  ],
 },
 AU: {
  timeZone: 'Australia/Melbourne', currency: 'AUD', madeIn: 'Victoria', location: 'Old Dairy, Ballarat, VIC', phone: '+6135550',
  places: [['Ballarat', 'VIC', '3350'], ['Hobart', 'TAS', '7000'], ['Sydney', 'NSW', '2000'], ['Canberra', 'ACT', '2601'], ['Adelaide', 'SA', '5000'], ['Brisbane', 'QLD', '4000'], ['Perth', 'WA', '6000'], ['Darwin', 'NT', '0800'], ['Geelong', 'VIC', '3220'], ['Cairns', 'QLD', '4870']],
  abroad: { line1: '12 Karangahape Road', line2: '', city: 'Auckland', state: 'AUK', zip: '1010', country: 'NZ' },
  postage: ({ country }, after) => country === 'NZ' ? 2200 : after >= 10000 ? 0 : 950,
  // GST is already inside the price and the postage: one eleventh of the total.
  taxInside: true, tax: ({ country }, after, postage) => country === 'AU' ? Math.round((after + postage) / 11) : 0,
  shipping: [{ region: 'Australia', country: 'AU', standardCents: 950, freeFromCents: 10000 }, { region: 'New Zealand', country: 'NZ', standardCents: 2200 }],
 },
}
