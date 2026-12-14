interface ChipProps {
  value: string;
}

export default function Chip({ value }: ChipProps) {
  return (
    <div className="py-1 px-2 font-semibold text-xs bg-white rounded-full text-slate-800">
      {value}
    </div>
  );
}
