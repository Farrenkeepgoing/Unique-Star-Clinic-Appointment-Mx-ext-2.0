const FULL_CLINIC_ADDRESS =
  'UniqueStar Child Neurodevelopment and Rehabilitation Center, 18, Jalan Mas, Taman Guan Joo Seng, 11600 Jelutong, Pulau Pinang';

export const CLINIC_CONTACT = {
  name: 'UniqueStar Child Neurodevelopment and Rehabilitation Center',
  streetAddress: '18, Jalan Mas, Taman Guan Joo Seng, 11600 Jelutong, Pulau Pinang',
  fullAddress: FULL_CLINIC_ADDRESS,
  phoneDisplay: '+60164037568',
  phoneHref: 'tel:+60164037568',
  whatsappUrl: 'https://wa.me/60164037568',
  mapsUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(FULL_CLINIC_ADDRESS)}`,
} as const;
