import React from "react";
import Link from "next/link";
import Image from "next/image";
import { Button } from "./ui/button";
import { ButtonProps } from "@/components/ui/button";
import { isCameraPath } from "@/lib/permissions-policy";

interface CardProps {
  imageSrc?: string;
  emoji?: string;
  icon?: React.ReactNode;
  title: string;
  href: string;
  buttonText: string;
  variant?: ButtonProps["variant"];
  disabled?: boolean;
}

const CustomCard: React.FC<CardProps> = ({
  imageSrc,
  emoji,
  icon,
  title,
  href,
  buttonText,
  variant = "default",
  disabled = false
}) => {
  return (
    <div className="border rounded-lg overflow-hidden shadow-md flex flex-col h-full">
      <div className="p-4 flex-1 flex flex-col items-center">
        {imageSrc ? (
          <div className="relative w-24 h-24 mb-4">
            <Image
              src={imageSrc}
              alt={title}
              fill
              className="object-contain"
            />
          </div>
        ) : icon ? (
          <div className="w-24 h-24 mb-4 flex items-center justify-center">
            {icon}
          </div>
        ) : emoji ? (
          <div className="w-24 h-24 mb-4 flex items-center justify-center">
            <span className="text-6xl">{emoji}</span>
          </div>
        ) : null}
        <h3 className="text-xl font-semibold text-center mb-4">{title}</h3>
        <div className="mt-auto w-full">
          {!disabled && isCameraPath(href) ? (
            // Kamera gerektiren sayfalara tam belge geçişiyle git; aksi hâlde
            // Next.js SPA geçişi önceki sayfanın `Permissions-Policy: camera=()`
            // başlığını korur ve tarayıcı izni olsa bile kamerayı reddeder.
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a href={href} className="w-full block">
              <Button
                variant={variant}
                className="w-full whitespace-pre-line"
                disabled={disabled}
              >
                {buttonText}
              </Button>
            </a>
          ) : (
            <Link prefetch={false} href={disabled ? "#" : href} className="w-full block">
              <Button
                variant={variant}
                className="w-full whitespace-pre-line"
                disabled={disabled}
              >
                {buttonText}
              </Button>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
};

export default CustomCard; 