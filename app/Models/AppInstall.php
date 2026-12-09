<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * AppInstall
 *
 * One account's install of a store app (table app_installs, App\Support\Packages).
 *
 * @property int $id
 * @property int $user_id
 * @property string $app_id
 * @property Carbon $installed_at
 */
class AppInstall extends Model
{
    public $timestamps = false;

    protected $fillable = ['user_id', 'app_id', 'installed_at'];

    protected function casts(): array
    {
        return ['installed_at' => 'datetime'];
    }
}
