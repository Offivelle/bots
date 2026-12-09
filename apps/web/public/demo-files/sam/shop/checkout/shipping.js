// How long a parcel takes, by country (working days), shown at the checkout.
const DAYS = {
  DE: [1, 2],
  // Austria goes through the Vienna hub: 3 to 5 days. (It said 1 to 2 before, copied from Germany.)
  AT: [3, 5],
  NL: [2, 3],
  FR: [3, 4],
};

export function shippingEstimate(country) {
  const days = DAYS[country];
  return days ? `${days[0]}–${days[1]} working days` : 'We will tell you by email';
}
