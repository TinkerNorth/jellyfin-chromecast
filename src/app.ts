import { RepeatMode } from '@jellyfin/sdk/lib/generated-client/models/repeat-mode';

import { startReceiver } from './components/maincontroller';
import './css/jellyfin.css';

window.mediaElement = document.getElementById('video-player');
window.repeatMode = RepeatMode.RepeatNone;

startReceiver();
