# WatchPair 3.0.3

## Installation

- **Browser** · Use Google Chrome or Chromium 116+ on desktop. Microsoft Edge, Brave and Opera also use Chromium, but we haven’t tested WatchPair in those browsers.
- **Video** · Choose a video on **YouTube**, **Vimeo**, or another video streaming website with an HTML5 player. Everyone needs to be able to open the same video, pause it and skip ahead. Each browser streams its own copy. Live streams and local files aren’t supported.

1. Extract the ZIP and keep the folder on your computer.
2. Open your browser’s Extensions page (`chrome://extensions` in Chrome) and turn on **Developer mode**.
3. Select **Load unpacked** and choose the folder containing `manifest.json`.
4. Pin WatchPair from the Extensions menu.

To update, replace the files in that folder, click **Reload** on the extension and refresh the video tab. Unpacked installations don’t update automatically.

## Start a party

1. Open the video and select **Host party**. If you start without a supported page open, WatchPair may open a default video site.
2. For a group, check **Allow up to 8 people with this link** before copying the invite.
3. Choose **Copy invite link** and share it privately. The link expires in 10 minutes.
4. Guests open the link in the browser profile where they installed WatchPair and select **Join party**.
5. Compare the six digits privately with each guest. Select **Approve guest** only when they match.
6. Guests review the destination if prompted. For some supported sites the video opens automatically after approval.

## Playback

- **Two viewers** can both play, pause, seek and change speed. With three to eight viewers, everyone can play or pause and the host controls seeking and speed.
- **Wait for everyone** pauses playback when a guest is buffering or reconnecting. Press play once everyone is ready. The host can change this setting under **People and settings**.
- **Next episode** · Choose another video in the same tab. Guests may need to approve the link. **Open and follow this series** allows more numbered episodes in that series for this party.
- **Invite more** · The host can invite more guests under **People and settings**. The host can also close the invite or remove a guest. If the host leaves, the party ends.

## Troubleshooting

- **Invite won’t open?** Paste the full link into WatchPair. The host can also use **Share a code instead**. Request a fresh invite if yours expired.
- **No video found?** Press play on the page, then open WatchPair from that tab. Only grant access to an embedded player you recognize.
- **Different timestamps?** Check that everyone chose the same version and episode. Ads and buffering can briefly interrupt sync. Some sites require you to open the same video manually.
- **Connection lost?** Keep the video tab open. WatchPair retries for up to two minutes. After a browser restart or timeout, ask the host for a new invite.

## Privacy

Use WatchPair with people you trust. Anyone with the invite can request access. A display name doesn’t prove someone’s identity.

- WatchPair remembers your optional name in the current browser profile. Clear it under **People → Edit name → Save**. The host can see the name before approval. Approved viewers see names and playback status.
- The host shares the video address and playback information after approval. Check the address for private information before sharing. WatchPair doesn’t transmit your video stream.
- The host and each guest connect over WebRTC. Their IP addresses may be visible to each other, even before approval. PeerJS Cloud helps establish connections. Network discovery and relay services may see connection metadata.
- The extension uses temporary tab access to find and control video players. It recognizes invite links on the reserved `watchpair.invalid` address. It may request access to individual embedded player sites. You can review site permissions in your browser’s extension settings.

WatchPair includes PeerJS 1.5.5. See [the bundled license](vendor/PeerJS-LICENSE.txt).
