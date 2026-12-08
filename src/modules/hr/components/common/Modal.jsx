import React from 'react';
import { X } from 'lucide-react';
import { useModalUX } from '../../../../shared/hooks/useModalUX';

export const Modal = ({ isOpen, onClose, title, subtitle, children, maxWidth = '550px' }) => {
  const { handleBackdropClick, handleCardClick } = useModalUX({ onClose, isOpen });

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 bg-slate-900/45 backdrop-blur-[2px] z-[1000] flex items-center justify-center p-2.5 sm:p-4 animate-fade-in"
      onClick={handleBackdropClick}
    >
      <div
        style={{ maxWidth }}
        className="popup-spring bg-white dark:bg-slate-900 rounded-2xl w-full shadow-lg overflow-hidden flex flex-col max-h-[92vh] sm:max-h-[90vh] border border-slate-200/80 dark:border-slate-800"
        onClick={handleCardClick}
      >
        {/* Modal Header */}
        <div className="shrink-0 px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between bg-white dark:bg-slate-900">
          <h3 className="text-[15px] font-bold text-slate-900 dark:text-slate-100 m-0">{title}</h3>
          <button
            onClick={onClose}
            className="bg-transparent border-0 text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 dark:hover:text-slate-200 cursor-pointer p-1.5 rounded-lg flex items-center justify-center transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 p-5 overflow-y-auto">
          {children}
        </div>
      </div>
    </div>
  );
};

export default Modal;
