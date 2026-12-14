# PureStream privacy policy

Last updated 14 December 2026.

PureStream is a browser extension that filters sexual content out of shows and movies, using scene
reports shared by its viewers. It's run by Houdiee (https://github.com/Houdiee/PureStream).

## What the server stores

- **An anonymous ID, hashed.** The extension makes a random ID in your browser. The server stores
  only its SHA-256 hash, never the ID itself, and it isn't linked to any account, name or email.
- **The scenes you share,** with the title they're for as the site shows it (the site, title,
  season, episode and episode title), their times, severity, the date each was first saved, and the version of
  PureStream that saved it (so a release that read a site wrong can be found and corrected). That
  includes your answers to "Was that scene …?" and "Did you skip a sexual scene?", and scenes you
  flag as wrong.

Shared scenes are counted with everyone else's to decide what's filtered for all viewers. Other viewers never see
your reports or your ID, only the filtered result.

## What the server receives but doesn't keep

Each time you watch, the extension asks the server for that title's scenes, sending the title, the
site, your ID and the version of PureStream. The server doesn't store or log these requests. When it logs an error, it records
the title, without your ID.

The server sees your IP address with each request. It keeps none of them: for the current day only, it counts how
many new anonymous IDs each network brought in, under a keyed hash of the network (never the address, and never
linked to your ID or your reports), so one machine can't make endless IDs. The server runs on Railway, behind Cloudflare, which passes requests on to it: both see the IP address of each
request, as any web host does, and may log it.

## What stays in your browser

Your settings, the scenes you keep "Just me", scenes you switch off, a count of the titles you've watched
and the last one counted (for an occasional request to donate) and the extension's logs stay in your browser. They leave it only when you
choose: a share link carries the scenes filtered for you in a title (below), and "Copy logs" (in the popup's Settings) copies the logs for you to paste into a bug
report (they hold the titles you watched, what PureStream did and its version, never your ID). Your browser's sync
may copy the settings and the anonymous ID to your other browsers.

## Share links

A share link holds one title as the site shows it (the site, title, season, episode and episode title) and the
scenes filtered for you in it: their times and severities. Nothing else about you. It goes only where you send it: the share page and the extension read it in
your browser, and it never reaches PureStream's server.

## The website

purestream.dev (the landing, share and donate pages) is served by Cloudflare, which sees each visitor's IP address,
as any web host does, and may log it. The pages set no cookies, run no analytics and load nothing from other sites.

## Donations

Donations are made on Stripe's checkout, from PureStream's donate page, which only passes Stripe the amount
and whether it's monthly. Stripe handles the payment and
your card details; PureStream never sees them. PureStream's Stripe account receives what Stripe passes
on for any payment (your name, email, country and the amount) and uses it only for the donation:
receipts, monthly support you can cancel, and refunds. It's never linked to your PureStream ID or reports.
Stripe's own privacy policy covers what Stripe keeps.

## What PureStream doesn't collect

Through the extension: no accounts, names, emails or payment details (donations, above, are separate); nothing
from sites other than the supported streaming sites; nothing from the video itself. Nothing is sold or shared with anyone else, or used for
advertising.

## Deleting your data

- **Your shared scenes,** for any title: open the scene manager while it plays (Alt+M) and delete
  them, or take back a flag. The server removes them.
- **Everything at once:** "Delete my data" in the popup's Settings deletes every scene you shared from the server,
  then everything PureStream keeps in your browser: your settings, "Just me" scenes, logs, the donation count and your
  anonymous ID (a new one is made next time).
- **Everything in your browser:** uninstall the extension.

## Filtering is best effort

Filtering comes from community reports and can miss scenes or filter the wrong ones. PureStream
comes with no warranty (see [LICENSE](LICENSE)).

## Questions

Email privacy@purestream.dev, or open an issue at https://github.com/Houdiee/PureStream/issues. Never post your ID
in an issue.

## Changes

Changes to this policy are made in this file; its history is in the repository.
