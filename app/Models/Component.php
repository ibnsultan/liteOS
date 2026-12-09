<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * Component
 *
 * A component an administrator approved from the store (App\Support\Components): its id, the name it provides, the
 * version on the server and its manifest (with "files", the list of its files, and "size", the download size).
 *
 * @property string $id
 * @property string $provides
 * @property string $version
 * @property array<string, mixed> $manifest
 * @property int|null $approved_by
 * @property Carbon|null $approved_at
 * @property string|null $previous_version
 * @property bool $is_default the build accounts get for its name until they choose another
 */
class Component extends Model
{
    protected $keyType = 'string';

    public $incrementing = false;

    protected $fillable = ['id', 'provides', 'version', 'manifest', 'approved_by', 'approved_at', 'previous_version', 'is_default'];

    protected function casts(): array
    {
        return ['manifest' => 'array', 'approved_at' => 'datetime', 'is_default' => 'boolean'];
    }
}
