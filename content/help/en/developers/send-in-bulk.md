---
title: Send messages in bulk with the API
summary: Message many people in one API call, on WhatsApp, SMS or email.
order: 3
---
Your software can send one message to many people at once.

## WhatsApp
Start a broadcast with an approved template, for up to 1,000 people per call. You can list the numbers or name a saved segment. It sends in the background and you can check its progress.

## SMS and email
Send a transactional template, such as an order update or a reminder, to up to 100 people per call. Each person can have their own details, and the reply says who it reached and why any failed. Offers and newsletters are sent from **Broadcasts** in the dashboard instead.

## Set it up
1. Open **Settings → API keys** and create a key.
2. For SMS or email, open **Templates**, choose a ready transactional template and press **Use via API** to copy an example.
3. See **Bulk messaging** in the API docs for every field.

## Retrying safely
Give each batch an Idempotency-Key. If your request is interrupted, send it again with the same key: people already messaged are not messaged twice.
