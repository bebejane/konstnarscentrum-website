import s from './Tooltip.module.scss';
import { useId } from 'react';

type Props = {
	text: string;
	label?: string;
	className?: string;
	align?: 'left' | 'right';
};

export default function Tooltip({
	text,
	label = 'Mer information',
	className,
	align = 'left',
}: Props) {
	const id = useId();

	return (
		<span className={`${s.tooltip} ${align === 'right' ? s.right : ''} ${className ?? ''}`}>
			<button
				type='button'
				className={s.button}
				aria-label={label}
				aria-describedby={id}
			>
				?
			</button>
			<span id={id} role='tooltip' className={s.bubble}>
				{text}
			</span>
		</span>
	);
}
