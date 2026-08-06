export function CurrencyDisplay({ gold }: { gold: number }) {
  const formatted = new Intl.NumberFormat("pt-BR", {
    maximumFractionDigits: 0,
  }).format(Math.trunc(gold));

  return (
    <div className="crows-currency" data-testid="currency">
      {formatted} ouro
    </div>
  );
}
