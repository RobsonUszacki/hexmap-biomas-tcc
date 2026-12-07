interface InfoHintProps {
  text: string;
}

export function InfoHint({ text }: InfoHintProps) {
  return (
    <span className="info-hint" tabIndex={0} title={text} aria-label={text}>
      i
    </span>
  );
}
