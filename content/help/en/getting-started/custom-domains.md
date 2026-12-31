---
title: Put your forms on your own domain
summary: Show your forms at an address on a domain you own.
order: 9
---
Your forms always work on ogadesk.com. You can also show them on your own domain, such as `forms.yourbusiness.com`. Open **Settings → Domains**.

## Your own subdomain
This is the safest way, because your website and email are not touched.
1. Enter an address such as `forms.yourbusiness.com` and press **Add**.
2. At your DNS provider, add the two records shown: a TXT record and a CNAME record. **Download records** gives you a file that many providers can import.
3. That is all. We check by itself, secure the address and email you when it is live.

## Your root domain
Use this only if you want `yourbusiness.com` itself to show your forms. A website on that address will stop loading.
1. Add the domain.
2. Where you bought it, replace its nameservers with the two shown.
3. If the domain already receives email, open **DNS records we copied** first and compare them with your current provider. We cannot see every record.

We email you when it is live, if something is still missing after a day, and if we could not connect it.

## Put a form on it
Open a form and go to its **Custom domain** tab. Pick the domain and a path. `/` is the front page of the domain; if another form already has it, choose a path such as `/contact`. Then press **Save address** and **Open**.

A path with no form on it shows a "no form at this address" page. A form with the bot check switched on cannot use your own domain.

How many domains you can add depends on your plan.
