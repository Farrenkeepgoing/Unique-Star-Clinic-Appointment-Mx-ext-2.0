import React from 'react';
import { Phone, MapPin, ExternalLink } from 'lucide-react';
import { CLINIC_CONTACT } from '../config/clinicInfo';

export const ClinicContactFooter: React.FC = () => {
  return (
    <footer
      aria-label="Clinic contact and address"
      className="bg-white border-t border-slate-200 py-2.5 sm:py-3 w-full"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 md:gap-4 min-w-0">
          <div className="space-y-0.5 min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-slate-900 leading-snug">
              {CLINIC_CONTACT.name}
            </h2>
            <a
              href={CLINIC_CONTACT.mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="group inline-flex items-start gap-1.5 text-[11px] sm:text-xs text-slate-600 hover:text-teal-800 transition-colors py-0.5 leading-snug"
            >
              <MapPin className="w-3.5 h-3.5 text-teal-700 shrink-0 mt-0.5" />
              <span className="underline-offset-2 group-hover:underline">
                {CLINIC_CONTACT.streetAddress}
                <span className="inline-flex items-center gap-1 ml-1.5 font-semibold text-teal-700 whitespace-nowrap">
                  <span>Maps</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </span>
              </span>
            </a>
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 shrink-0">
            <a
              href={CLINIC_CONTACT.phoneHref}
              className="min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-teal-600 hover:bg-teal-50/50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-teal-600"
            >
              <Phone className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span className="font-mono tabular-nums">{CLINIC_CONTACT.phoneDisplay}</span>
            </a>

            <a
              href={CLINIC_CONTACT.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[40px] px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-[#25D366] hover:bg-[#25D366]/5 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-[#25D366]"
            >
              <svg
                viewBox="0 0 32 32"
                className="w-[18px] h-[18px] shrink-0"
                aria-hidden="true"
              >
                <path
                  fill="#25D366"
                  d="M16 2.5C8.544 2.5 2.5 8.544 2.5 16c0 2.38.622 4.703 1.803 6.75L2.5 29.5l6.912-1.766A13.44 13.44 0 0 0 16 29.5c7.456 0 13.5-6.044 13.5-13.5S23.456 2.5 16 2.5Z"
                />
                <path
                  fill="#FFFFFF"
                  d="M22.24 19.34c-.32-.16-1.9-.94-2.19-1.05-.29-.11-.5-.16-.71.16-.21.32-.82 1.05-1 1.26-.19.21-.37.24-.69.08-.32-.16-1.36-.5-2.59-1.6-.96-.85-1.6-1.91-1.79-2.23-.19-.32-.02-.49.14-.65.14-.14.32-.37.48-.56.16-.19.21-.32.32-.53.11-.21.05-.4-.03-.56-.08-.16-.71-1.72-.98-2.36-.26-.62-.52-.54-.71-.55h-.61c-.21 0-.56.08-.85.4-.29.32-1.11 1.09-1.11 2.65 0 1.56 1.14 3.07 1.3 3.28.16.21 2.24 3.42 5.42 4.8.76.33 1.35.52 1.81.67.76.24 1.45.21 2 .13.61-.09 1.9-.78 2.17-1.53.27-.75.27-1.39.19-1.53-.08-.13-.29-.21-.61-.37Z"
                />
              </svg>
              <span>WhatsApp</span>
            </a>
          </div>
        </div>
      </div>
    </footer>
  );
};
