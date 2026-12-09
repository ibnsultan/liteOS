<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * components: several approved builds may provide the same name (Python core and Python full), so "provides" is no
 * longer unique, and one build per name is the default for accounts that haven't chosen (App\Support\Components). The
 * builds already approved were the only one for their name, so each becomes its name's default.
 */
return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::table('components', function (Blueprint $table) {
            $table->dropUnique(['provides']);
            $table->index('provides');
            $table->boolean('is_default')->default(false);
        });
        DB::table('components')->update(['is_default' => true]);
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::table('components', function (Blueprint $table) {
            $table->dropIndex(['provides']);
            $table->dropColumn('is_default');
            $table->unique('provides');
        });
    }
};
