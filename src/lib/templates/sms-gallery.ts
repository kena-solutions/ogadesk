// Example SMS messages offered when writing a new SMS template. Short, brand-neutral, with variables the
// customer can keep or remove. English for now.

export interface SmsExample {
  id: string
  name: string
  body: string
}

export const SMS_GALLERY: SmsExample[] = [
  { id: 'order-confirmed', name: 'Order confirmed', body: 'Hi {{first_name}}, your order is confirmed. We will message you when it is on its way.' },
  { id: 'delivery-update', name: 'Delivery update', body: 'Hi {{first_name}}, your delivery is on its way and should arrive today.' },
  { id: 'appointment-reminder', name: 'Appointment reminder', body: 'Hi {{first_name}}, a reminder of your appointment tomorrow. Reply to this message if you need to change it.' },
  { id: 'payment-received', name: 'Payment received', body: 'Hi {{first_name}}, we have received your payment. Thank you!' },
  { id: 'promotion', name: 'Promotion', body: 'Hi {{first_name}}, this week only: enjoy a special offer on your next order. Visit us to find out more.' },
  { id: 'follow-up', name: 'Follow-up', body: 'Hi {{first_name}}, just checking in. Is there anything we can help you with?' },
  { id: 'thank-you', name: 'Thank you', body: 'Hi {{first_name}}, thank you for choosing us. We appreciate you!' },
  { id: 'back-in-stock', name: 'Back in stock', body: 'Good news {{first_name}}, the item you asked about is back in stock. Get yours before it sells out.' },
]
