import { version as clientVersion } from '../package.json';
import './css/settings.css';
import { mountSettingsApp } from './ui/settingsApp';

mountSettingsApp({
    clientVersion,
    doc: document
});
