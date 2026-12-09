<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Support\Carbon;

/**
 * StoreApp
 *
 * A store app on this LiteOS (table apps, App\Support\Packages): its id, name, the version in use and that version's
 * manifest. Who approved it is empty for one put on from the command line.
 *
 * @property string $id
 * @property string $name
 * @property string $version
 * @property array<string, mixed> $manifest
 * @property int|null $approved_by
 * @property Carbon|null $approved_at
 * @property string|null $previous_version
 */
class StoreApp extends Model
{
    protected $table = 'apps';

    protected $keyType = 'string';

    public $incrementing = false;

    protected $fillable = ['id', 'name', 'version', 'manifest', 'approved_by', 'approved_at', 'previous_version'];

    protected function casts(): array
    {
        return ['manifest' => 'array', 'approved_at' => 'datetime'];
    }

    /** @return HasMany<AppInstall, $this> */
    public function installs(): HasMany
    {
        return $this->hasMany(AppInstall::class, 'app_id');
    }
}
