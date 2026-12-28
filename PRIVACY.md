# WatchPair privacy policy

WatchPair synchronizes playback for an invite-only watch party. Each viewer streams their own video. WatchPair does not send the video, audio, a screen recording, cookies or a copy of your browsing history to the party. There is no WatchPair account, advertising or analytics service.

## When you connect

- **Name.** Your display name is optional. A guest’s chosen name is visible to the host after invite verification and before approval. Approved viewers see everyone’s names, roles and playback status. Names do not verify identity.
- **Invites.** The extension recognizes links on the reserved `watchpair.invalid` address. It reads the link or code you provide to find the party and verify access. It uses a derived party identifier, random IDs, verification messages and temporary reconnect keys. Share invites privately. A link or code can remain in your clipboard, browser history or messaging app.
- **Network information.** When you host or join, PeerJS Cloud handles connection setup. Google STUN and PeerJS TURN services can help find or relay a connection. They may receive IP addresses, connection identifiers, timing information and network details. An IP address can suggest an approximate location. The host and a connecting guest may learn each other’s IP address before approval. WatchPair does not request device location. Use it only with people you trust.

## When you watch

WatchPair checks accessible tab addresses to recognize invites and locate the party page. It examines the selected page and permitted frames for video players, embedded site addresses and playback state. This lets it find the right player, request access when needed and follow video changes.

After approval, the host sends the video page address and playback information to guests. Some recognized video links open automatically. For other pages, guests can review the address and choose whether to follow a series. WatchPair drops fragments and most query parameters, but the path or video ID may identify what you watch or contain private information. Check the link before hosting.

Play, pause, seek, playback speed, video duration, position, buffering, readiness and timing signals travel over encrypted WebRTC data channels. The host coordinates group playback and shares participant status. The video provider still receives each viewer’s normal requests under its own privacy policy.

## Storage and controls

- WatchPair remembers your display name in the local Chrome profile. It uses a browser-managed key to encrypt the saved name. Anyone using that profile can still see the name in WatchPair. Save a blank name under **People → Edit name**, or leave the name blank the next time you host or join, to remove it. Removing the extension removes its local profile data.
- WatchPair keeps party state and reconnect keys in memory for the session. Invites expire after 10 minutes or sooner if closed. A disconnected guest can reconnect for up to two minutes. Leaving ends your connection. Ending the party stops sharing for everyone. Other people may retain information already shared.
- Chrome manages site permissions. WatchPair asks Chrome to remove temporary embedded-site grants it added when a party ends normally. If Chrome closes unexpectedly, check **Extensions → WatchPair → Details → Site access**. You can revoke grants or remove the extension there.

The publisher does not operate a database of parties or viewing history. Network and video providers control their own retention. No data is sold, used for advertising, used for credit decisions or shared for unrelated purposes. WatchPair uses and transfers information obtained through Google APIs in accordance with the Chrome Web Store User Data Policy, including its Limited Use requirements.

## Questions or deletion help

Contact the publisher through the developer contact on the Chrome Web Store listing. You can also use [WatchPair support](https://github.com/isaachuahy/watchpair/issues) for general questions. Issues are public. Never post an invite, verification number, private video address or other personal information there.
