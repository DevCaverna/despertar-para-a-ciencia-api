import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
	IsInt,
	IsOptional,
	IsString,
	Max,
	MaxLength,
	Min,
} from 'class-validator';

export class ListAcademicWorksQueryDto {
	@ApiPropertyOptional({
		description:
			'Case-insensitive lookup in title, DOI, authors, or journal.',
		maxLength: 120,
	})
	@IsOptional()
	@Transform(({ value }) =>
		typeof value === 'string' ? value.trim() : value,
	)
	@IsString()
	@MaxLength(120)
	search?: string;

	@ApiPropertyOptional({
		default: 1,
		minimum: 1,
		maximum: Number.MAX_SAFE_INTEGER,
		type: 'integer',
	})
	@Type(() => Number)
	@IsInt()
	@Min(1)
	@Max(Number.MAX_SAFE_INTEGER)
	page = 1;

	@ApiPropertyOptional({
		default: 20,
		minimum: 1,
		maximum: 100,
		type: 'integer',
	})
	@Type(() => Number)
	@IsInt()
	@Min(1)
	@Max(100)
	perPage = 20;
}
