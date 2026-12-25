import { createRoot } from 'react-dom/client';
import { CustomerChat } from './CustomerChat.tsx';
import { Console } from './Console.tsx';
import '@fontsource-variable/noto-sans';
import './style.css';

const chatId = location.pathname.match(/^\/chat\/([\w-]+)$/)?.[1];
createRoot(document.getElementById('root')!).render(chatId ? <CustomerChat id={chatId} /> : <Console />);
