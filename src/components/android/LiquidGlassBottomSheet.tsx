import React from 'react';
import { AnimatePresence, motion } from 'motion/react';

interface LiquidGlassBottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

export const LiquidGlassBottomSheet: React.FC<LiquidGlassBottomSheetProps> = ({
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  footer,
}) => {
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="absolute inset-0 bg-[#0F1523]/30 backdrop-blur-[4px]"
          />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 340 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.45 }}
            onDragEnd={(_e, info) => {
              if (info.offset.y > 110 || info.velocity.y > 500) {
                onClose();
              }
            }}
            className="relative z-10 w-full max-h-[88vh] flex flex-col rounded-t-[28px] liquid-glass overflow-hidden"
            style={{
              paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            }}
          >
            {/* Centered 36dp x 4dp translucent drag handle */}
            <div className="pt-2.5 pb-2 flex justify-center shrink-0">
              <div className="w-[36px] h-[4px] rounded-full bg-[#0F1523]/20" />
            </div>

            {(title || subtitle) && (
              <div className="px-5 pb-3 border-b border-white/60 shrink-0">
                {title && (
                  <h3 className="ps-android-heading text-[18px] font-bold text-[#0F1523] leading-snug">
                    {title}
                  </h3>
                )}
                {subtitle && (
                  <p className="text-[12px] text-[#475569] mt-0.5">{subtitle}</p>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
              {children}
            </div>

            {footer && (
              <div className="px-4 py-3 border-t border-white/70 bg-white/75 backdrop-blur-xl shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
