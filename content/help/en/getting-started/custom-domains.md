---
title: Put your forms on your own domain
summary: Show your forms at an address on a domain you own.
order: 9
---
Your forms always work on ogadesk.com. You can also show them on your own domain, such as `forms.yourbusiness.com`. Open **Settings → Branding** and find **Domains**.

## Your own subdomain
This is the safest way, because your website and email are not touched.
1. Enter an address such as `forms.yourbusiness.com` and press **Add**.
2. At your DNS provider, add the two records shown: a TXT record and a CNAME record.
3. Press **Check now**. It tells you what is still missing. New records can take from a few minutes to a day to show up.

## Your root domain
Use this only if you want `yourbusiness.com` itself to show your form. A website on that address will stop loading.
1. Add the domain and the TXT record shown, then press **Check now**.
2. We list the DNS records we found. Compare them with your current provider, especially email records, because we cannot see every record.
3. Confirm, then replace the nameservers at your domain provider with the two shown.

## Use it on a form
Once the domain says **Live**, open a form, press **Share** and pick it. Links, the QR code and the embed code use it. To show a form on the front page of your domain, choose it under **Front page shows** in Settings.

A form with the bot check switched on cannot use your own domain.

How many domains you can add depends on your plan.
