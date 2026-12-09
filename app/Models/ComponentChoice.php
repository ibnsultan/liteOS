<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Carbon;

/**
 * ComponentChoice
 *
 * The build one account chose for a name, when it isn't the default (table component_choices, App\Support\Components).
 *
 * @property int $id
 * @property int $user_id
 * @property string $provides
 * @property string $component_id
 * @property Carbon $chosen_at
 */
class ComponentChoice extends Model
{
    public $timestamps = false;

    protected $fillable = ['user_id', 'provides', 'component_id', 'chosen_at'];

    protected function casts(): array
    {
        return ['chosen_at' => 'datetime'];
    }
}
