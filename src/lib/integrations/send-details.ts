// The message a teammate's booking or payment link posts to the customer in the chat. Written in the teammate's language
// (the app locale they were using), since the workspace has no stored customer language. Pure: the caller sends it.

import type { BookingData, PaymentData } from './context'

interface Words {
  booked: string
  when: string
  join: string
  invite: string
  pay: string
  payHere: string
  updated: string
  cancelled: string
}

const WORDS: Record<string, Words> = {
  en: { booked: 'Your appointment is booked: {title}', when: '{date} at {time} ({tz}), {minutes} min', join: 'Join the meeting: {link}', invite: 'A calendar invitation was sent to {email}.', pay: 'Payment of {amount} for {description}', payHere: 'Pay securely here: {link}', updated: 'Your appointment was updated: {title}', cancelled: 'Your appointment was cancelled: {title} ({when})' },
  fr: { booked: 'Votre rendez-vous est confirmé : {title}', when: '{date} à {time} ({tz}), {minutes} min', join: 'Rejoindre la réunion : {link}', invite: 'Une invitation a été envoyée à {email}.', pay: 'Paiement de {amount} pour {description}', payHere: 'Payez en toute sécurité ici : {link}', updated: 'Votre rendez-vous a été modifié : {title}', cancelled: 'Votre rendez-vous a été annulé : {title} ({when})' },
  es: { booked: 'Tu cita está reservada: {title}', when: '{date} a las {time} ({tz}), {minutes} min', join: 'Únete a la reunión: {link}', invite: 'Se envió una invitación de calendario a {email}.', pay: 'Pago de {amount} por {description}', payHere: 'Paga de forma segura aquí: {link}', updated: 'Tu cita fue actualizada: {title}', cancelled: 'Tu cita fue cancelada: {title} ({when})' },
  pt: { booked: 'Seu agendamento está confirmado: {title}', when: '{date} às {time} ({tz}), {minutes} min', join: 'Entre na reunião: {link}', invite: 'Um convite de calendário foi enviado para {email}.', pay: 'Pagamento de {amount} por {description}', payHere: 'Pague com segurança aqui: {link}', updated: 'Seu agendamento foi atualizado: {title}', cancelled: 'Seu agendamento foi cancelado: {title} ({when})' },
  ko: { booked: '예약이 확정되었습니다: {title}', when: '{date} {time} ({tz}), {minutes}분', join: '미팅 참여: {link}', invite: '{email}(으)로 캘린더 초대를 보냈습니다.', pay: '{description} 결제 금액 {amount}', payHere: '여기에서 안전하게 결제하세요: {link}', updated: '예약이 변경되었습니다: {title}', cancelled: '예약이 취소되었습니다: {title} ({when})' },
  ar: { booked: 'تم تأكيد موعدك: {title}', when: '{date} الساعة {time} ({tz})، {minutes} دقيقة', join: 'انضم إلى الاجتماع: {link}', invite: 'تم إرسال دعوة التقويم إلى {email}.', pay: 'دفع {amount} مقابل {description}', payHere: 'ادفع بأمان من هنا: {link}', updated: 'تم تحديث موعدك: {title}', cancelled: 'تم إلغاء موعدك: {title} ({when})' },
  hi: { booked: 'आपकी अपॉइंटमेंट बुक हो गई है: {title}', when: '{date}, {time} ({tz}), {minutes} मिनट', join: 'मीटिंग से जुड़ें: {link}', invite: '{email} पर कैलेंडर आमंत्रण भेजा गया है।', pay: '{description} के लिए {amount} का भुगतान', payHere: 'यहाँ सुरक्षित रूप से भुगतान करें: {link}', updated: 'आपकी अपॉइंटमेंट अपडेट हो गई है: {title}', cancelled: 'आपकी अपॉइंटमेंट रद्द कर दी गई है: {title} ({when})' },
  id: { booked: 'Janji temu Anda sudah dipesan: {title}', when: '{date} pukul {time} ({tz}), {minutes} menit', join: 'Gabung ke pertemuan: {link}', invite: 'Undangan kalender dikirim ke {email}.', pay: 'Pembayaran {amount} untuk {description}', payHere: 'Bayar dengan aman di sini: {link}', updated: 'Janji temu Anda diperbarui: {title}', cancelled: 'Janji temu Anda dibatalkan: {title} ({when})' },
  sw: { booked: 'Miadi yako imehifadhiwa: {title}', when: '{date} saa {time} ({tz}), dakika {minutes}', join: 'Jiunge na mkutano: {link}', invite: 'Mwaliko wa kalenda umetumwa kwa {email}.', pay: 'Malipo ya {amount} kwa {description}', payHere: 'Lipa kwa usalama hapa: {link}', updated: 'Miadi yako imesasishwa: {title}', cancelled: 'Miadi yako imeghairiwa: {title} ({when})' },
}

const fill = (tpl: string, v: Record<string, string | number>) => tpl.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ''))
const wordsFor = (locale: string) => WORDS[locale.split('-')[0]!.toLowerCase()] ?? WORDS.en!

function longDate(date: string, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
  } catch {
    return date
  }
}

export function formatMoney(amount: number, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amount)
  } catch {
    return `${currency} ${amount}`
  }
}

export function bookingMessage(d: BookingData, locale: string): string {
  const w = wordsFor(locale)
  const lines = [
    fill(w.booked, { title: d.title }),
    fill(w.when, { date: longDate(d.localDate, locale), time: d.localTime, tz: d.timezone, minutes: d.minutes }),
    d.meetLink ? fill(w.join, { link: d.meetLink }) : null,
    d.inviteEmail ? fill(w.invite, { email: d.inviteEmail }) : null,
  ]
  return lines.filter(Boolean).join('\n')
}

/** Sent after a teammate changes an appointment's time or title. */
export function appointmentUpdatedMessage(d: Pick<BookingData, 'title' | 'localDate' | 'localTime' | 'timezone' | 'minutes' | 'meetLink'>, locale: string): string {
  const w = wordsFor(locale)
  return [
    fill(w.updated, { title: d.title }),
    fill(w.when, { date: longDate(d.localDate, locale), time: d.localTime, tz: d.timezone, minutes: d.minutes }),
    d.meetLink ? fill(w.join, { link: d.meetLink }) : null,
  ]
    .filter(Boolean)
    .join('\n')
}

/** Sent after a teammate deletes an appointment. */
export function appointmentCancelledMessage(d: { title: string; localDate: string; localTime: string; timezone: string }, locale: string): string {
  const w = wordsFor(locale)
  return fill(w.cancelled, { title: d.title, when: `${longDate(d.localDate, locale)}, ${d.localTime} (${d.timezone})` })
}

export function paymentMessage(d: PaymentData, locale: string): string {
  const w = wordsFor(locale)
  return [fill(w.pay, { amount: formatMoney(d.amount, d.currency, locale), description: d.description }), fill(w.payHere, { link: d.link })].join('\n')
}
