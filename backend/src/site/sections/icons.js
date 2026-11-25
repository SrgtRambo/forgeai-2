// Shared inline SVG icons for sections (stroke style, currentColor).
// Services pick an icon per item: an explicit content icon wins,
// otherwise a keyword match on the service name/description, with a
// check mark as the neutral fallback.

export const ICON_PATHS = {
  check: '<polyline points="4 12.5 9.5 18 20 6.5"></polyline>',
  bolt: '<polygon points="13 2 4 14 11 14 9 22 20 9 13 9"></polygon>',
  shield: '<path d="M12 3l7 3v5c0 5-3.5 8-7 9-3.5-1-7-4-7-9V6z"></path>',
  star: '<polygon points="12 3 14.7 8.6 20.8 9.4 16.3 13.7 17.4 19.8 12 17 6.6 19.8 7.7 13.7 3.2 9.4 9.3 8.6"></polygon>',
  chart: '<line x1="6" y1="20" x2="6" y2="12"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="18" y1="20" x2="18" y2="9"></line>',
  chat: '<path d="M4 5h16v11H9l-5 4z"></path>',
  clock: '<circle cx="12" cy="12" r="9"></circle><polyline points="12 7 12 12 15 14"></polyline>',
  leaf: '<path d="M5 19C5 10 12 4 20 4c0 9-5 15-13 15"></path><line x1="5" y1="19" x2="12" y2="12"></line>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"></path>',
  scissors: '<circle cx="6" cy="6" r="3"></circle><circle cx="6" cy="18" r="3"></circle><line x1="20" y1="4" x2="8.12" y2="15.88"></line><line x1="14.47" y1="14.48" x2="20" y2="20"></line><line x1="8.12" y1="8.12" x2="12" y2="12"></line>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line>',
  truck: '<rect x="1" y="3" width="15" height="13" rx="1"></rect><path d="M16 8h4l3 3v5h-7V8z"></path><circle cx="5.5" cy="18.5" r="2.5"></circle><circle cx="18.5" cy="18.5" r="2.5"></circle>',
  heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path>',
  home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline>',
  camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle>',
  coffee: '<path d="M18 8h1a4 4 0 0 1 0 8h-1"></path><path d="M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"></path><line x1="6" y1="1" x2="6" y2="4"></line><line x1="10" y1="1" x2="10" y2="4"></line><line x1="14" y1="1" x2="14" y2="4"></line>',
  dollar: '<line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path>',
  phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6A19.79 19.79 0 0 1 2.12 4.18 2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"></path>',
};

export function iconSvg(name, cls = "icon") {
  const inner = ICON_PATHS[name] || ICON_PATHS.check;
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
}

const SERVICE_ICON_RULES = [
  [/repair|fix|maintenance|install|plumb|electric|mechanic/, "wrench"],
  [/cut|trim|salon|barber|styl/, "scissors"],
  [/book|schedul|appointment|reserv/, "calendar"],
  [/deliver|moving|shipping|transport/, "truck"],
  [/care|health|wellness|therapy/, "heart"],
  [/clean|home|house|real estate/, "home"],
  [/photo|video|film/, "camera"],
  [/coffee|cafe|food|catering|bakery/, "coffee"],
  [/price|cost|budget|financ/, "dollar"],
  [/call|support|consult/, "phone"],
  [/fast|quick|same.day|express/, "bolt"],
  [/guarantee|warranty|protect|secur/, "shield"],
  [/green|eco|sustainab/, "leaf"],
  [/quality|premium/, "star"],
];

export function iconForService(item) {
  if (item && typeof item.icon === "string" && ICON_PATHS[item.icon]) return item.icon;
  const text = `${item?.heading || ""} ${item?.title || ""} ${item?.body || ""} ${item?.description || ""}`.toLowerCase();
  for (const [pattern, name] of SERVICE_ICON_RULES) {
    if (pattern.test(text)) return name;
  }
  return "check";
}
